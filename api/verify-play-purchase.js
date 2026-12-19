// api/verify-play-purchase.js
// Confirma no Google Play uma assinatura comprada no app Android, confirma
// (acknowledge) a compra e registra a assinatura no Supabase.
// Variaveis de ambiente necessarias (Vercel):
//   GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_KEY (chave privada PEM),
//   PLAY_PACKAGE_NAME (padrao br.com.useestudai.twa), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import crypto from 'node:crypto';

const b64url = (b) => Buffer.from(b).toString('base64url');

async function tokenGoogle() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = (process.env.GOOGLE_SERVICE_ACCOUNT_KEY || '').replace(/\\n/g, '\n');
  const agora = Math.floor(Date.now() / 1000);
  const corpo = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: agora,
    exp: agora + 3300,
  }))}`;
  const assinatura = crypto.createSign('RSA-SHA256').update(corpo).sign(key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${corpo}.${assinatura}`,
    }),
  });
  const d = await r.json();
  if (!d.access_token) throw new Error('Falha ao autenticar no Google Play.');
  return d.access_token;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const { GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!GOOGLE_SERVICE_ACCOUNT_EMAIL || !GOOGLE_SERVICE_ACCOUNT_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: 'Cobrança pelo Google Play ainda não configurada.' });
  }

  const { purchaseToken, sku } = req.body || {};
  const jwtUsuario = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!purchaseToken || !sku || !jwtUsuario) return res.status(400).json({ error: 'Dados incompletos.' });

  try {
    // 1. Quem e o usuario (valida o login do Supabase)
    const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${jwtUsuario}`, apikey: SUPABASE_SERVICE_ROLE_KEY },
    });
    if (!u.ok) return res.status(401).json({ error: 'Sessão inválida.' });
    const usuario = await u.json();

    // 2. Consulta a compra no Google Play
    const pacote = process.env.PLAY_PACKAGE_NAME || 'br.com.useestudai.twa';
    const acesso = await tokenGoogle();
    const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pacote}/purchases/subscriptions/${encodeURIComponent(sku)}/tokens/${encodeURIComponent(purchaseToken)}`;
    const c = await fetch(base, { headers: { Authorization: `Bearer ${acesso}` } });
    const compra = await c.json();
    if (!c.ok) return res.status(400).json({ error: 'Compra não encontrada no Google Play.' });

    const expira = Number(compra.expiryTimeMillis || 0);
    // paymentState: 1 = pago, 2 = teste gratis
    const valida = expira > Date.now() && [1, 2].includes(compra.paymentState);
    if (!valida) return res.status(402).json({ error: 'Assinatura não está ativa.' });

    // 3. Confirma (acknowledge) — o Google estorna se nao for confirmada em 3 dias
    if (compra.acknowledgementState === 0) {
      await fetch(`${base}:acknowledge`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${acesso}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
    }

    // 4. Registra a assinatura
    const status = compra.paymentState === 2 ? 'trialing' : 'active';
    await fetch(`${SUPABASE_URL}/rest/v1/subscriptions`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        user_id: usuario.id,
        status,
        plan: 'estudai_mensal',
        mercado_pago_subscription_id: `play:${purchaseToken.slice(0, 60)}`,
      }),
    });

    return res.status(200).json({ ok: true, status, expiraEm: expira });
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao confirmar a assinatura.' });
  }
}
