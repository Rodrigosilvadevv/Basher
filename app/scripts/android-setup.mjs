// Prepara o projeto Android (rode na pasta app/):
//   npm install
//   npm run build
//   npx cap add android          (só na primeira vez)
//   node scripts/android-setup.mjs
//   npx cap sync android
// Depois coloque o google-services.json do Firebase em android/app/ e abra no Android Studio.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('android');
if (!fs.existsSync(root)) {
  console.error('Pasta android/ não encontrada. Rode antes: npx cap add android');
  process.exit(1);
}

// 1) Permissões: notificações, câmera/microfone (ligações), localização
const manifest = path.join(root, 'app/src/main/AndroidManifest.xml');
let xml = fs.readFileSync(manifest, 'utf8');
const perms = [
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
];
const missing = perms.filter((p) => !xml.includes(`"${p}"`));
if (missing.length) {
  xml = xml.replace('</manifest>', `${missing.map((p) => `    <uses-permission android:name="${p}" />`).join('\n')}\n</manifest>`);
}
if (!xml.includes('android.hardware.camera')) {
  xml = xml.replace('</manifest>', '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n</manifest>');
}
// teclado: a tela encolhe e o campo de mensagem fica visível
xml = xml.replace(/android:windowSoftInputMode="[^"]*"/, 'android:windowSoftInputMode="adjustResize"');
if (!xml.includes('windowSoftInputMode')) {
  xml = xml.replace(/<activity\b/, '<activity\n            android:windowSoftInputMode="adjustResize"');
}
// deep link do login (basher://auth/callback)
if (!xml.includes('android:scheme="basher"')) {
  xml = xml.replace(
    /(<intent-filter>\s*<action android:name="android.intent.action.MAIN" \/>[\s\S]*?<\/intent-filter>)/,
    `$1
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="basher" />
            </intent-filter>`,
  );
}
// ícone padrão da notificação + canal padrão
if (!xml.includes('default_notification_channel_id')) {
  xml = xml.replace(
    /<application([^>]*)>/,
    `<application$1>
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="messages" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_color" android:resource="@color/notification_color" />`,
  );
}
fs.writeFileSync(manifest, xml);

// 2) Cor da notificação
const colors = path.join(root, 'app/src/main/res/values/colors.xml');
if (!fs.existsSync(colors)) {
  fs.writeFileSync(colors, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="notification_color">#8B5CF6</color>\n</resources>\n');
} else if (!fs.readFileSync(colors, 'utf8').includes('notification_color')) {
  fs.writeFileSync(colors, fs.readFileSync(colors, 'utf8').replace('</resources>', '    <color name="notification_color">#8B5CF6</color>\n</resources>'));
}

// 3) Firebase (push): o Capacitor só liga o plugin google-services se o arquivo existir
const gs = path.join(root, 'app/google-services.json');
console.log('✔ AndroidManifest atualizado (permissões, teclado, deep link, notificações)');
if (!fs.existsSync(gs)) {
  console.log('⚠ Falta android/app/google-services.json — baixe no Firebase Console (app Android br.com.basher.app). Sem ele o push no Android não funciona.');
} else {
  console.log('✔ google-services.json encontrado');
}
