package center.belite.student;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Locks the keys of saved course videos with a key that lives in the phone's own
 * key store. That key cannot be copied off the phone, so a saved lesson is of no
 * use anywhere else. Also keeps screenshots and screen recorders out while a
 * lesson plays.
 */
@CapacitorPlugin(name = "CourseVault")
public class CourseVaultPlugin extends Plugin {

    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "course-videos";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int NONCE_BYTES = 12;
    private static final int SEAL_BITS = 128;

    @PluginMethod
    public void seal(PluginCall call) {
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            byte[] nonce = cipher.getIV();
            byte[] sealed = cipher.doFinal(call.getString("value", "").getBytes(StandardCharsets.UTF_8));
            byte[] all = Arrays.copyOf(nonce, nonce.length + sealed.length);
            System.arraycopy(sealed, 0, all, nonce.length, sealed.length);
            answer(call, Base64.encodeToString(all, Base64.NO_WRAP));
        } catch (Exception error) {
            call.reject("This phone could not lock the lesson.");
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        try {
            byte[] all = Base64.decode(call.getString("value", ""), Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(SEAL_BITS, all, 0, NONCE_BYTES));
            byte[] value = cipher.doFinal(all, NONCE_BYTES, all.length - NONCE_BYTES);
            answer(call, new String(value, StandardCharsets.UTF_8));
        } catch (Exception error) {
            call.reject("This phone could not unlock the lesson.");
        }
    }

    /** Throws the key away: whatever was locked with it can never be opened again. */
    @PluginMethod
    public void forget(PluginCall call) {
        try {
            KeyStore store = KeyStore.getInstance(STORE);
            store.load(null);
            store.deleteEntry(ALIAS);
            call.resolve();
        } catch (Exception error) {
            call.reject("The key could not be deleted.");
        }
    }

    @PluginMethod
    public void secure(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            call.resolve();
        });
    }

    private static void answer(PluginCall call, String value) {
        JSObject result = new JSObject();
        result.put("value", value);
        call.resolve(result);
    }

    private static synchronized SecretKey key(boolean make) throws Exception {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        if (!make) throw new IllegalStateException("No key");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }
}
