import { initializeApp } from 'firebase/app'
import { getAnalytics, isSupported } from 'firebase/analytics'
import { getAuth, onAuthStateChanged, onIdTokenChanged, signInAnonymously, linkWithCredential, signInWithEmailAndPassword, EmailAuthProvider } from 'firebase/auth'
import { getFirestore, collection, query, where, onSnapshot, addDoc, updateDoc, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore'

// Web API key is a public identifier, not a secret; access is guarded by firestore.rules
const firebaseConfig = {
  apiKey: 'AIzaSyBWvcedO3jMqHpMaAhNADappLGGYHaUbWg',
  authDomain: 'cronos-3cf15.firebaseapp.com',
  projectId: 'cronos-3cf15',
  storageBucket: 'cronos-3cf15.firebasestorage.app',
  messagingSenderId: '448568359094',
  appId: '1:448568359094:web:fd4c114873e704833f4e17',
  measurementId: 'G-8JCHWS7TMC',
}

export const app = initializeApp(firebaseConfig)
const auth = getAuth(app)
const db = getFirestore(app)

// Analytics needs cookies + an http(s) origin; skip it where unsupported (e.g. Electron loading file://)
isSupported().then((ok) => ok && getAnalytics(app))

// Desktop starts anonymous (then links an email); the phone passes anonymous:false and shows its own login screen
export function onUser(cb, onError, { anonymous = true } = {}) {
  return onAuthStateChanged(auth, (u) => {
    if (u) cb(u.uid, u)
    else if (anonymous) signInAnonymously(auth).catch(onError)
    else cb(null)
  })
}

// Keeps the uid, so existing data stays; the anonymous user becomes an email user
export async function linkEmail(email, password) {
  await linkWithCredential(auth.currentUser, EmailAuthProvider.credential(email, password))
}
export async function signInEmail(email, password) {
  await signInWithEmailAndPassword(auth, email, password)
}
export const idToken = () => auth.currentUser.getIdToken()
export const currentEmail = () => auth.currentUser?.email ?? null
// linkWithCredential fires no auth-state event, so callers re-read after it; token changes cover sign-in/out
export const onAccount = (cb) => onIdTokenChanged(auth, (u) => cb(u?.email ?? null))

// Data lives under users/{uid}/… so firestore.rules can lock each user to their own documents
const col = (uid, name) => collection(db, 'users', uid, name)
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }))

export const watchTodos = (uid, cb, onError) =>
  onSnapshot(col(uid, 'todos'), (s) => cb(rows(s).sort((a, b) => a.createdAt - b.createdAt)), onError)
export const addTodo = (uid, text) => addDoc(col(uid, 'todos'), { text, done: false, createdAt: Date.now() })
export const toggleTodo = (uid, t) => updateDoc(doc(col(uid, 'todos'), t.id), { done: !t.done })
export const removeTodo = (uid, id) => deleteDoc(doc(col(uid, 'todos'), id))

// date is 'YYYY-MM-DD'; sorting by time client-side avoids needing a composite index
export const watchEvents = (uid, date, cb, onError) =>
  onSnapshot(query(col(uid, 'events'), where('date', '==', date)), (s) => cb(rows(s).sort((a, b) => a.time.localeCompare(b.time))), onError)
// from..to inclusive ('YYYY-MM-DD'); a range on one field needs no composite index either
export const watchEventsRange = (uid, from, to, cb, onError) =>
  onSnapshot(query(col(uid, 'events'), where('date', '>=', from), where('date', '<=', to)),
    (s) => cb(rows(s).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))), onError)
export const addEvent =(uid, date, time, title) => addDoc(col(uid, 'events'), { date, time, title, createdAt: Date.now() })
export const removeEvent = (uid, id) => deleteDoc(doc(col(uid, 'events'), id))
// one-time read of events from `from` ('YYYY-MM-DD') on, soonest first — for "… 일정 취소해줘"
export const upcomingEvents = async (uid, from) =>
  rows(await getDocs(query(col(uid, 'events'), where('date', '>=', from))))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))

// the laptop's now-playing, shown on the phone: one doc, overwritten on each track / play-state change
const mediaDoc = (uid) => doc(db, 'users', uid, 'state', 'media')
export const saveMedia = (uid, session) => setDoc(mediaDoc(uid), { session, at: Date.now() })
export const watchMedia = (uid, cb, onError) => onSnapshot(mediaDoc(uid), (s) => cb(s.data() ?? null), onError)
