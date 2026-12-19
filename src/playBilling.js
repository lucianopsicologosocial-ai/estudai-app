// Google Play Billing para o app Android (TWA) via Digital Goods API.
// Regra do Google Play: dentro do app instalado pela Play Store a assinatura
// deve ser vendida pelo Google Play Billing. Por isso, dentro do app NAO
// mostramos formulario do Asaas nem link/texto mandando pagar pelo site.

export const PLAY_BILLING_URL = 'https://play.google.com/billing';
export const PLAY_SKU = 'estudai_mensal';

// Detecta se o site esta rodando dentro do app Android (TWA).
export function estaNoAppAndroid() {
  try {
    if (sessionStorage.getItem('estudai_twa') === '1') return true;
    if (document.referrer && document.referrer.startsWith('android-app://')) {
      sessionStorage.setItem('estudai_twa', '1');
      return true;
    }
  } catch (_) { /* sessionStorage indisponivel */ }
  return false;
}

export function playBillingDisponivel() {
  return typeof window !== 'undefined' && 'getDigitalGoodsService' in window && 'PaymentRequest' in window;
}

// Abre a tela de compra do Google Play e devolve o token da compra.
export async function comprarNoGooglePlay(sku = PLAY_SKU) {
  const service = await window.getDigitalGoodsService(PLAY_BILLING_URL);
  const request = new PaymentRequest([
    { supportedMethods: PLAY_BILLING_URL, data: { sku } },
  ]);
  const resposta = await request.show();
  const purchaseToken = resposta.details?.purchaseToken;
  return { service, resposta, purchaseToken, sku };
}
