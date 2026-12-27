// iyzico Abonelik API istemcisi (https://docs.iyzico.com → Abonelik).
// Kart bilgisi bize hiç gelmez: kart iyzico'nun ödeme formunda girilir, iyzico saklar ve her ay kendisi çeker.
// Kimlik doğrulama: IYZWSv2 (HMAC-SHA256), bkz. "HMACSHA256 Kimlik Doğrulama".
import crypto from "node:crypto";

export interface IyzicoKeys {
  apiKey: string;
  secretKey: string;
  /** Webhook imzasını doğrulamak için (iyzico panelindeki Üye İşyeri No) */
  merchantId?: string;
  sandbox?: boolean;
}

export class IyzicoError extends Error {
  constructor(message: string, public code?: string, public httpStatus = 0) { super(message); }
}

export interface IyzicoCustomer {
  name: string;
  surname: string;
  email: string;
  gsmNumber: string;
  identityNumber: string;
  billingAddress: { contactName: string; city: string; country: string; address: string; zipCode?: string };
}

/** Abonelik ayrıntısındaki bir dönem ödemesi */
export interface IyzicoOrder {
  referenceCode: string;
  price: number;
  currencyCode?: string;
  startPeriod: number | string;
  endPeriod: number | string;
  orderStatus: "WAITING" | "SUCCESS" | "FAILED" | string;
  paymentAttempts?: { paymentStatus?: string; errorMessage?: string; createdDate?: number | string }[];
}
export interface IyzicoSubscription {
  referenceCode: string;
  customerReferenceCode?: string;
  pricingPlanReferenceCode?: string;
  subscriptionStatus: "ACTIVE" | "PENDING" | "UNPAID" | "UPGRADED" | "CANCELED" | "EXPIRED" | string;
  startDate?: number | string;
  endDate?: number | string;
  orders?: IyzicoOrder[];
}

export const iyzicoBase = (sandbox?: boolean) => (sandbox ? "https://sandbox-api.iyzipay.com" : "https://api.iyzipay.com");

/** IYZWSv2 yetki başlığı: base64("apiKey:..&randomKey:..&signature:" + hex(HMAC-SHA256(randomKey + uriPath + body, secretKey))) */
export function iyzicoAuth(keys: Pick<IyzicoKeys, "apiKey" | "secretKey">, randomKey: string, uriPath: string, body: string) {
  const sig = crypto.createHmac("sha256", keys.secretKey).update(randomKey + uriPath + body).digest("hex");
  return "IYZWSv2 " + Buffer.from(`apiKey:${keys.apiKey}&randomKey:${randomKey}&signature:${sig}`, "utf8").toString("base64");
}

/** Abonelik bildirimi imzası (X-IYZ-SIGNATURE-V3): hex(HMAC-SHA256(merchantId + secretKey + eventType + subscriptionRef + orderRef + customerRef, secretKey)) */
export function iyzicoWebhookSignature(keys: IyzicoKeys, ev: { iyziEventType?: string; subscriptionReferenceCode?: string; orderReferenceCode?: string; customerReferenceCode?: string }) {
  const s = `${keys.merchantId ?? ""}${keys.secretKey}${ev.iyziEventType ?? ""}${ev.subscriptionReferenceCode ?? ""}${ev.orderReferenceCode ?? ""}${ev.customerReferenceCode ?? ""}`;
  return crypto.createHmac("sha256", keys.secretKey).update(s).digest("hex");
}

/** iyzico tarihleri: ms sayısı ya da metin */
export const iyziTime = (v: unknown): number => {
  if (typeof v === "number") return v;
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return n;
  const t = Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : 0;
};

export function iyzicoClient(keys: IyzicoKeys, f: typeof fetch = fetch, baseOverride?: string) {
  const base = (baseOverride ?? iyzicoBase(keys.sandbox)).replace(/\/+$/, "");
  const call = async <T = Record<string, unknown>>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const rnd = `${Date.now()}${crypto.randomBytes(6).toString("hex")}`;
    const uriPath = path.split("?")[0];
    let r: Response;
    try {
      r = await f(base + path, {
        method,
        headers: { Authorization: iyzicoAuth(keys, rnd, uriPath, payload), "x-iyzi-rnd": rnd, "Content-Type": "application/json", Accept: "application/json" },
        body: payload || undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new IyzicoError((e as Error).name === "TimeoutError" ? "iyzico yanıt vermedi (zaman aşımı)." : `iyzico'ya ulaşılamadı: ${(e as Error).message}`);
    }
    const j = (await r.json().catch(() => ({}))) as { status?: string; errorMessage?: string; errorCode?: string };
    if (j.status !== "success") throw new IyzicoError(j.errorMessage || `iyzico hatası (${r.status})`, j.errorCode, r.status);
    return j as T;
  };
  type Data<T> = { data: T };
  return {
    /** Anahtarları dener (ücretsiz): ürün listesini okur */
    test: () => call("GET", "/v2/subscription/products?page=1&count=1"),
    createProduct: async (name: string, description: string) =>
      (await call<Data<{ referenceCode: string }>>("POST", "/v2/subscription/products", { locale: "tr", conversationId: crypto.randomUUID(), name, description })).data.referenceCode,
    createPlan: async (productRef: string, p: { name: string; price: number }) =>
      (await call<Data<{ referenceCode: string }>>("POST", `/v2/subscription/products/${encodeURIComponent(productRef)}/pricing-plans`, {
        locale: "tr", conversationId: crypto.randomUUID(), name: p.name, price: p.price, currencyCode: "TRY",
        paymentInterval: "MONTHLY", paymentIntervalCount: 1, planPaymentType: "RECURRING",
      })).data.referenceCode,
    /** Kartla abonelik başlatma formu. checkoutFormContent iyzico'nun ödeme formunu yükleyen betiktir. */
    initCheckout: (a: { pricingPlanReferenceCode: string; callbackUrl: string; conversationId: string; customer: IyzicoCustomer }) =>
      call<{ token: string; checkoutFormContent: string; tokenExpireTime?: number }>("POST", "/v2/subscription/checkoutform/initialize", {
        locale: "tr", conversationId: a.conversationId, callbackUrl: a.callbackUrl, pricingPlanReferenceCode: a.pricingPlanReferenceCode,
        subscriptionInitialStatus: "ACTIVE", customer: a.customer,
      }),
    checkoutResult: async (token: string) =>
      (await call<Data<{ referenceCode: string; customerReferenceCode: string; subscriptionStatus: string; pricingPlanReferenceCode?: string; startDate?: number; endDate?: number }>>("GET", `/v2/subscription/checkoutform/${encodeURIComponent(token)}`)).data,
    subscription: async (ref: string): Promise<IyzicoSubscription | null> => {
      const d = (await call<Data<{ items?: IyzicoSubscription[] } & Partial<IyzicoSubscription>>>("GET", `/v2/subscription/subscriptions/${encodeURIComponent(ref)}`)).data;
      return d.items?.[0] ?? (d.referenceCode ? (d as IyzicoSubscription) : null);
    },
    cancel: (ref: string) => call("POST", `/v2/subscription/subscriptions/${encodeURIComponent(ref)}/cancel`, { subscriptionReferenceCode: ref }),
    retry: (orderRef: string) => call("POST", "/v2/subscription/operation/retry", { referenceCode: orderRef }),
    /**
     * Tek seferlik ödeme formu (Ödeme Formu / Checkout Form; abonelik eklentisi gerekmez).
     * Bireysel pakette kullanılır: kart bir kez çekilir, saklanmaz.
     */
    initPayment: (a: { price: number; callbackUrl: string; conversationId: string; basketId: string; item: { id: string; name: string }; buyer: IyzicoCustomer & { id: string; ip: string } }) => {
      const price = a.price.toFixed(2);
      const addr = a.buyer.billingAddress;
      return call<{ token: string; checkoutFormContent: string; paymentPageUrl?: string; tokenExpireTime?: number }>("POST", "/payment/iyzipos/checkoutform/initialize/auth/ecom", {
        locale: "tr", conversationId: a.conversationId, price, paidPrice: price, currency: "TRY", basketId: a.basketId, paymentGroup: "PRODUCT",
        callbackUrl: a.callbackUrl, enabledInstallments: [1, 2, 3, 6],
        buyer: {
          id: a.buyer.id, name: a.buyer.name, surname: a.buyer.surname, gsmNumber: a.buyer.gsmNumber, email: a.buyer.email, identityNumber: a.buyer.identityNumber,
          registrationAddress: addr.address, city: addr.city, country: addr.country, ip: a.buyer.ip,
        },
        billingAddress: { contactName: addr.contactName, city: addr.city, country: addr.country, address: addr.address },
        shippingAddress: { contactName: addr.contactName, city: addr.city, country: addr.country, address: addr.address },
        basketItems: [{ id: a.item.id, name: a.item.name, category1: "Yazılım hizmeti", itemType: "VIRTUAL", price }],
      });
    },
    /** Ödeme formunun sonucu (belirteci biz saklarız; dönüşte gelen değere güvenilmez) */
    paymentResult: (token: string, conversationId?: string) =>
      call<{ paymentStatus?: string; paymentId?: string; paidPrice?: number | string; price?: number | string; basketId?: string; fraudStatus?: number; conversationId?: string }>("POST", "/payment/iyzipos/checkoutform/auth/ecom/detail", { locale: "tr", token, conversationId }),
    /** Kart değiştirme formu */
    cardUpdate: (a: { customerReferenceCode: string; subscriptionReferenceCode?: string; callbackUrl: string; conversationId: string }) =>
      call<{ token: string; checkoutFormContent: string }>("POST", "/v2/subscription/card-update/checkoutform/initialize", { locale: "tr", ...a }),
  };
}
export type IyzicoClient = ReturnType<typeof iyzicoClient>;
