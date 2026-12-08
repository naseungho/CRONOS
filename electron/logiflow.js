// logiflow (the user's inventory web app, Firebase project logflow-cba5d): watch products and report the ones whose
// stock fell below their safety stock — the same rule as logiflow's own 안전 재고 미달 table.
// Runs in the main process so the logiflow password never reaches the page. Needs in .env:
//   LOGIFLOW_API_KEY / LOGIFLOW_PROJECT_ID / LOGIFLOW_APP_ID   (logiflow's public web config, from its .env)
//   LOGIFLOW_EMAIL / LOGIFLOW_PASSWORD                         (a logiflow account; a 기사(driver) account can read)
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { collection, getFirestore, onSnapshot } from 'firebase/firestore'

export const short = (p) => (p.safetyStock ?? 0) > 0 && (p.stock ?? 0) < p.safetyStock

// onChange({ short: [{ id, name, stock, safetyStock }], fresh: [...just fell short, or short and dropped further], first })
// Returns a stop function, or null when .env has no logiflow account (the feature is simply off).
export function watchLowStock(env, onChange, onError) {
  const { LOGIFLOW_API_KEY, LOGIFLOW_PROJECT_ID, LOGIFLOW_APP_ID, LOGIFLOW_EMAIL, LOGIFLOW_PASSWORD } = env
  if (!LOGIFLOW_API_KEY || !LOGIFLOW_PROJECT_ID || !LOGIFLOW_EMAIL || !LOGIFLOW_PASSWORD) return null
  const app = initializeApp({
    apiKey: LOGIFLOW_API_KEY, projectId: LOGIFLOW_PROJECT_ID, appId: LOGIFLOW_APP_ID,
    authDomain: `${LOGIFLOW_PROJECT_ID}.firebaseapp.com`,
  }, 'logiflow')
  let stop = () => {}, stopped = false
  let known = null // id → stock of the products short at the last snapshot; null until the first one
  signInWithEmailAndPassword(getAuth(app), LOGIFLOW_EMAIL, LOGIFLOW_PASSWORD).then(() => {
    if (stopped) return
    stop = onSnapshot(collection(getFirestore(app), 'products'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(short)
        .map(({ id, name, stock = 0, safetyStock }) => ({ id, name: name ?? id, stock, safetyStock }))
        .sort((a, b) => a.stock - a.safetyStock - (b.stock - b.safetyStock))
      const fresh = known ? list.filter((p) => !known.has(p.id) || p.stock < known.get(p.id)) : list
      onChange({ short: list, fresh, first: !known })
      known = new Map(list.map((p) => [p.id, p.stock]))
    }, onError)
  }, onError)
  return () => { stopped = true; stop() }
}
