// Rebuilds twa/CRONOS.apk (a Trusted Web Activity that opens https://cronos-phone.vercel.app in Chrome).
// Needs @bubblewrap/core installed next to this file's runner: `npm i @bubblewrap/core@1.24.1` in a tool folder,
// then `node twa/build.mjs` from that folder. Keep cronos.keystore + keystore-password.txt: a new key means
// a new fingerprint in mobile/public/.well-known/assetlinks.json and an uninstall/reinstall on the phone.
import { TwaManifest, TwaGenerator, Config, JdkHelper, AndroidSdkTools, ConsoleLog } from '@bubblewrap/core'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const DIR = 'C:/Users/hahab/OneDrive/Desktop/CRONOS/twa'
const PROJ = path.join(DIR, 'android')
const log = new ConsoleLog('twa')

const m = await TwaManifest.fromWebManifest('https://cronos-phone.vercel.app/assets/manifest-BoiRkOmD.webmanifest')
Object.assign(m, {
  packageId: 'com.cronos.phone', name: 'CRONOS', launcherName: 'CRONOS', startUrl: '/',
  appVersionName: '1.0.0', appVersionCode: 1, enableNotifications: false,
  signingKey: { path: path.join(DIR, 'cronos.keystore'), alias: 'cronos' },
})
fs.writeFileSync(path.join(DIR, 'twa-manifest.json'), JSON.stringify(m.toJson(), null, 2) + '\n')
fs.rmSync(PROJ, { recursive: true, force: true })
await new TwaGenerator().createTwaProject(PROJ, m, log)

const config = new Config('C:/Program Files/Android/Android Studio1/jbr', 'C:/Users/hahab/AppData/Local/Android/Sdk')
// AndroidSdkTools.create() wants a bubblewrap-style sdk folder (bin/ or tools/); Android Studio's SDK works as is
const sdk = new AndroidSdkTools(process, config, new JdkHelper(process, config), log)
// GradleWrapper runs a bare 'gradlew.bat', which Windows won't find in the project folder without a shell
execFileSync(path.join(PROJ, 'gradlew.bat'), ['assembleRelease'], { cwd: PROJ, env: sdk.getEnv(), shell: true, stdio: 'inherit' })
const aligned = path.join(DIR, 'aligned.apk')
await sdk.zipalign(path.join(PROJ, 'app/build/outputs/apk/release/app-release-unsigned.apk'), aligned)
// sdk.apksigner runs java through a shell, which breaks on "Program Files"; call it directly
execFileSync(path.join(config.jdkPath, 'bin', 'java.exe'), ['-jar', path.join(config.androidSdkPath, 'build-tools/34.0.0/lib/apksigner.jar'), 'sign',
  '--ks', path.join(DIR, 'cronos.keystore'), '--ks-key-alias', 'cronos', '--ks-pass', 'file:' + path.join(DIR, 'keystore-password.txt'),
  '--out', path.join(DIR, 'CRONOS.apk'), aligned], { stdio: 'inherit' })
fs.rmSync(aligned)
console.log('APK:', path.join(DIR, 'CRONOS.apk'))
