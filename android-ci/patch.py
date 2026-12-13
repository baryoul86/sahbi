# Prepara il progetto Android di Capacitor per Sahbi:
# versione, permessi, link bond.sahbi.app://auth, AdMob, Play Billing e plugin nativo.
import json, os, re, sys

RUN = int(os.environ.get('RUN', '1'))
CODE = 100 + RUN  # sempre più alto delle versioni "con Chrome" (1..99)
BETA = os.environ.get('BETA', '0') == '1'
NAME = f'2.0.{RUN}' + ('-prova' if BETA else '')
# 🧪 Versione di prova: l'app apre il sito con ?beta=1 (funzioni nuove visibili solo qui).
if BETA:
    cp = 'capacitor.config.json'; c = json.load(open(cp))
    c['server']['url'] = c['server']['url'] + ('&' if '?' in c['server']['url'] else '?') + 'beta=1'
    json.dump(c, open(cp, 'w'), indent=2); print('Versione di prova:', c['server']['url'])
A = 'android/app'
ad = json.load(open('../android-ci/admob.json'))
# Codici di PROVA ufficiali di Google finché quelli veri non ci sono.
APP_ID = ad.get('appId') or 'ca-app-pub-3940256099942544~3347511713'
REWARDED = ad.get('rewarded') or 'ca-app-pub-3940256099942544/5224354917'
if not ad.get('appId'): print('::warning::AdMob Android: codici di PROVA (mancano i codici veri in android-ci/admob.json)')

# --- build.gradle dell'app: versione, dipendenze, codice AdMob ---
p = f'{A}/build.gradle'; s = open(p).read()
s = re.sub(r'versionCode \d+', f'versionCode {CODE}', s)
s = re.sub(r'versionName "[^"]*"', f'versionName "{NAME}"', s)
s = s.replace('defaultConfig {', 'defaultConfig {\n        buildConfigField "String", "ADMOB_REWARDED", "\\"%s\\""\n        manifestPlaceholders = [admobAppId: "%s"]' % (REWARDED, APP_ID), 1)
if 'buildFeatures' not in s:
    s = s.replace('android {', 'android {\n    buildFeatures { buildConfig true }', 1)
s = s.replace('dependencies {', 'dependencies {\n    implementation "com.google.android.gms:play-services-ads:24.4.0"\n    implementation "com.android.billingclient:billing:8.0.0"\n    implementation "com.google.android.ump:user-messaging-platform:3.2.0"', 1)
open(p, 'w').write(s)

# --- AndroidManifest: permessi, AdMob, link di ritorno dal login ---
p = f'{A}/src/main/AndroidManifest.xml'; s = open(p).read()
perms = ['android.permission.INTERNET', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS',
         'android.permission.CAMERA', 'com.android.vending.BILLING', 'com.google.android.gms.permission.AD_ID']
for perm in perms:
    if perm not in s: s = s.replace('</manifest>', f'    <uses-permission android:name="{perm}" />\n</manifest>')
s = s.replace('<application', '<application', 1)
s = s.replace('</application>', '        <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="${admobAppId}" />\n    </application>', 1)
link = ('            <intent-filter>\n'
        '                <action android:name="android.intent.action.VIEW" />\n'
        '                <category android:name="android.intent.category.DEFAULT" />\n'
        '                <category android:name="android.intent.category.BROWSABLE" />\n'
        '                <data android:scheme="bond.sahbi.app" android:host="auth" />\n'
        '            </intent-filter>\n')
s = re.sub(r'(<activity[^>]*MainActivity[\s\S]*?)(</activity>)', lambda m: m.group(1) + link + '        ' + m.group(2), s, count=1)
s = s.replace('android:launchMode="singleTask"', 'android:launchMode="singleTask" android:screenOrientation="portrait"', 1)
open(p, 'w').write(s)

# --- plugin nativo e registrazione in MainActivity ---
d = f'{A}/src/main/java/bond/sahbi/app'
os.makedirs(d, exist_ok=True)
open(f'{d}/SahbiAndroidPlugin.java', 'w').write(open('../android-ci/SahbiAndroidPlugin.java').read())
open(f'{d}/MainActivity.java', 'w').write('''package bond.sahbi.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SahbiAndroidPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
''')
print('Android pronto:', NAME, CODE, 'AdMob', APP_ID.split('~')[0][:24] + '…')
