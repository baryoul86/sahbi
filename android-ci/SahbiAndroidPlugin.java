package bond.sahbi.app;

// Plugin nativo di Sahbi per Android:
// - rewarded: video AdMob con premio (conferma firmata lato server: user_id + custom_data = tipo di premio)
// - product / buy / owned: abbonamento Google Play Billing (il token va al server, che verifica e conferma)
import android.app.Activity;

import androidx.annotation.NonNull;

import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.gms.ads.rewarded.ServerSideVerificationOptions;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

import java.util.Collections;
import java.util.List;

@CapacitorPlugin(name = "SahbiAndroid")
public class SahbiAndroidPlugin extends Plugin {
    private BillingClient billing;
    private PluginCall buyCall;
    private ProductDetails product;
    private boolean adsReady = false;

    // Consenso RGPD (UMP di Google, messaggio creato in AdMob → Privacy e messaggi): chiesto prima della prima pubblicità.
    private void withConsent(Activity act, Runnable next) {
        ConsentInformation ci = UserMessagingPlatform.getConsentInformation(act);
        ci.requestConsentInfoUpdate(act, new ConsentRequestParameters.Builder().build(),
                () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(act, err -> { if (!adsReady) { adsReady = true; MobileAds.initialize(getContext(), s -> {}); } next.run(); }),
                err -> { if (!adsReady) { adsReady = true; MobileAds.initialize(getContext(), s -> {}); } next.run(); });
    }

    @Override
    public void load() {
        billing = BillingClient.newBuilder(getContext())
                .setListener(this::onPurchases)
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .build();
    }

    // ---------- AdMob: video con premio ----------
    @PluginMethod
    public void rewarded(PluginCall call) {
        String unit = call.getString("unitId", "");
        if (unit == null || unit.isEmpty()) unit = BuildConfig.ADMOB_REWARDED;
        final String unitId = unit;
        final String userId = call.getString("userId", "");
        final String kind = call.getString("kind", "chat");
        Activity act = getActivity();
        act.runOnUiThread(() -> withConsent(act, () -> RewardedAd.load(act, unitId, new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
            @Override
            public void onAdLoaded(@NonNull RewardedAd ad) {
                ad.setServerSideVerificationOptions(new ServerSideVerificationOptions.Builder().setUserId(userId).setCustomData(kind).build());
                final boolean[] earned = {false};
                ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                    @Override
                    public void onAdDismissedFullScreenContent() {
                        JSObject r = new JSObject(); r.put("earned", earned[0]); call.resolve(r);
                    }
                    @Override
                    public void onAdFailedToShowFullScreenContent(@NonNull AdError e) {
                        call.reject("show: " + e.getMessage());
                    }
                });
                ad.show(act, item -> earned[0] = true);
            }
            @Override
            public void onAdFailedToLoad(@NonNull LoadAdError e) {
                call.reject("load: " + e.getMessage());
            }
        })));
    }

    // ---------- Google Play Billing ----------
    private void connected(Runnable next, PluginCall call) {
        if (billing.isReady()) { next.run(); return; }
        billing.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult r) {
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) next.run();
                else call.reject("billing: " + r.getDebugMessage());
            }
            @Override
            public void onBillingServiceDisconnected() { /* si riconnette alla prossima chiamata */ }
        });
    }

    @PluginMethod
    public void product(PluginCall call) {
        String id = call.getString("id", "sahbi_pro");
        connected(() -> {
            QueryProductDetailsParams p = QueryProductDetailsParams.newBuilder().setProductList(Collections.singletonList(
                    QueryProductDetailsParams.Product.newBuilder().setProductId(id).setProductType(BillingClient.ProductType.SUBS).build())).build();
            billing.queryProductDetailsAsync(p, (r, res) -> {
                List<ProductDetails> list = res.getProductDetailsList();
                if (list == null || list.isEmpty()) { call.resolve(new JSObject()); return; }
                product = list.get(0);
                JSObject o = new JSObject();
                o.put("id", product.getProductId());
                String price = "", trial = "";
                List<ProductDetails.SubscriptionOfferDetails> offers = product.getSubscriptionOfferDetails();
                if (offers != null) for (ProductDetails.SubscriptionOfferDetails of : offers) {
                    for (ProductDetails.PricingPhase ph : of.getPricingPhases().getPricingPhaseList()) {
                        if (ph.getPriceAmountMicros() == 0 && trial.isEmpty()) trial = ph.getBillingPeriod();
                        else if (ph.getPriceAmountMicros() > 0 && price.isEmpty()) price = ph.getFormattedPrice();
                    }
                }
                o.put("price", price); o.put("trial", trial);
                call.resolve(o);
            });
        }, call);
    }

    @PluginMethod
    public void buy(PluginCall call) {
        if (product == null || product.getSubscriptionOfferDetails() == null || product.getSubscriptionOfferDetails().isEmpty()) { call.reject("no product"); return; }
        // Prima offerta disponibile per questa persona (Google mette per prima la prova gratuita se vale).
        String token = product.getSubscriptionOfferDetails().get(0).getOfferToken();
        BillingFlowParams f = BillingFlowParams.newBuilder().setProductDetailsParamsList(Collections.singletonList(
                BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product).setOfferToken(token).build())).build();
        buyCall = call;
        getActivity().runOnUiThread(() -> {
            BillingResult r = billing.launchBillingFlow(getActivity(), f);
            if (r.getResponseCode() != BillingClient.BillingResponseCode.OK && buyCall != null) { buyCall.reject("launch: " + r.getDebugMessage()); buyCall = null; }
        });
    }

    // ⚡ Pacchetti di gettoni (prodotti "consumabili", INAPP): il server controlla l'acquisto e lo consuma.
    @PluginMethod
    public void buyItem(PluginCall call) {
        String id = call.getString("id", "");
        if (id.isEmpty()) { call.reject("no product"); return; }
        connected(() -> {
            QueryProductDetailsParams q = QueryProductDetailsParams.newBuilder().setProductList(Collections.singletonList(
                    QueryProductDetailsParams.Product.newBuilder().setProductId(id).setProductType(BillingClient.ProductType.INAPP).build())).build();
            billing.queryProductDetailsAsync(q, (r, res) -> {
                List<ProductDetails> list = res.getProductDetailsList();
                if (list == null || list.isEmpty()) { call.reject("not_found"); return; }
                BillingFlowParams f = BillingFlowParams.newBuilder().setProductDetailsParamsList(Collections.singletonList(
                        BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(list.get(0)).build())).build();
                buyCall = call;
                getActivity().runOnUiThread(() -> {
                    BillingResult br = billing.launchBillingFlow(getActivity(), f);
                    if (br.getResponseCode() != BillingClient.BillingResponseCode.OK && buyCall != null) { buyCall.reject("launch: " + br.getDebugMessage()); buyCall = null; }
                });
            });
        }, call);
    }

    // Pacchetti pagati ma non ancora accreditati (app chiusa durante il pagamento): si riprovano all'avvio.
    @PluginMethod
    public void ownedItems(PluginCall call) {
        connected(() -> billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (r, list) -> {
            JSArray a = new JSArray();
            for (Purchase p : list) {
                if (p.getPurchaseState() != Purchase.PurchaseState.PURCHASED) continue;
                JSObject o = new JSObject(); o.put("token", p.getPurchaseToken()); o.put("sku", p.getProducts().isEmpty() ? "" : p.getProducts().get(0)); a.put(o);
            }
            JSObject res = new JSObject(); res.put("purchases", a); call.resolve(res);
        }), call);
    }

    private void onPurchases(BillingResult r, List<Purchase> list) {
        if (buyCall == null) return;
        PluginCall c = buyCall; buyCall = null;
        if (r.getResponseCode() == BillingClient.BillingResponseCode.USER_CANCELED) { JSObject o = new JSObject(); o.put("cancelled", true); c.resolve(o); return; }
        if (r.getResponseCode() != BillingClient.BillingResponseCode.OK || list == null || list.isEmpty()) { c.reject("buy: " + r.getDebugMessage()); return; }
        Purchase p = list.get(0);
        JSObject o = new JSObject(); o.put("token", p.getPurchaseToken()); o.put("sku", p.getProducts().isEmpty() ? "" : p.getProducts().get(0));
        o.put("pending", p.getPurchaseState() != Purchase.PurchaseState.PURCHASED);
        c.resolve(o);
    }

    @PluginMethod
    public void owned(PluginCall call) {
        connected(() -> billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(), (r, list) -> {
            JSArray a = new JSArray();
            for (Purchase p : list) {
                JSObject o = new JSObject(); o.put("token", p.getPurchaseToken()); o.put("sku", p.getProducts().isEmpty() ? "" : p.getProducts().get(0)); a.put(o);
            }
            JSObject res = new JSObject(); res.put("purchases", a); call.resolve(res);
        }), call);
    }
}
