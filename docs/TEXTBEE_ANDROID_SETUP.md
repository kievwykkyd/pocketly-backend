# Pocketly OTP Setup — TextBee Android SMS Gateway

**Requirements:** One Android phone (Android 7+) with an active Philippine SIM (unli-text promo or regular load) and Wi-Fi or mobile data.

---

### Step 1: Create a free TextBee account
1. Go to **https://textbee.dev** and sign up (free, no credit card required).
2. **Verify your email address** via the link TextBee emails you *(required — unverified accounts fail API requests)*.

---

### Step 2: Install the TextBee Android app
1. On the Android phone, open **https://textbee.dev/download** and download the APK.
2. Open the downloaded APK to install it.
3. If prompted, allow **"Install unknown apps"** and tap **"Install anyway"** if Google Play Protect shows a prompt.

---

### Step 3: Grant SMS permissions
1. Open the TextBee app and allow **SMS permissions**.
2. *(Android 13/14/15+ note)* If SMS permission is greyed out for sideloaded apps:
   - Long-press the **TextBee** app icon → tap **App info**.
   - Tap the top-right `⋮` menu → select **Allow restricted settings**.
   - Go back to **Permissions** and enable **SMS**.

---

### Step 4: Link the phone to the TextBee dashboard
1. In the TextBee app, tap **Get Started** / **Sign in with TextBee** — the app will display a short pairing code (e.g., `K7QX-2M9P`).
2. On the TextBee web dashboard (**https://textbee.dev**), click **Add device**, enter the pairing code, and click **Connect**.
   - *(If using an older app version, choose **Add device → QR code** on the web dashboard and scan it with the app.)*

---

### Step 5: Prevent Android from putting the app to sleep
1. Open Phone **Settings → Apps → TextBee → Battery**.
2. Set battery usage to **Unrestricted** *(or **No restrictions** on Xiaomi / Oppo / Vivo / Realme)*.
3. Keep the phone powered on and connected to Wi-Fi/mobile data during testing or demo.

---

### Step 6: Send these 2 values from the TextBee web dashboard
From **https://textbee.dev**, copy and send back:
1. **API Key** — go to **API Keys** → click **Generate / Create API Key**.
2. **Device ID** — shown next to your linked Android phone under **Devices**.
3. *(Dual-SIM phones only)* Also note whether your active load/unli-text SIM is in **SIM 1** (`0`) or **SIM 2** (`1`).
