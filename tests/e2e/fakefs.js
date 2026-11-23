// Firestore/Auth falsos para teste: dados em localStorage, sincronizados entre guias por BroadcastChannel.
const K = '__fakefs';
const DEL = {__del: true};
const load = () => JSON.parse(localStorage.getItem(K) || '{}');
let DB = load();
const bc = new BroadcastChannel('fakefs');
const ls = {};
const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
const snap = p => { const d = DB[p]; return {exists: () => d !== undefined, data: () => clone(d), id: p.split('/').pop(), metadata: {hasPendingWrites: false}}; };
const fire = p => (ls[p] || []).forEach(f => setTimeout(() => f(snap(p)), window.__LAT || 30));
bc.onmessage = e => { DB = load(); fire(e.data); };
const save = p => { localStorage.setItem(K, JSON.stringify(DB)); fire(p); bc.postMessage(p); window.__ESCRITAS = (window.__ESCRITAS || 0) + 1; };
export class FieldPath { constructor(...s){ this.s = s; } }
export const deleteField = () => DEL;
export const arrayUnion = (...v) => ({__au: v});
export const arrayRemove = (...v) => ({__ar: v});
export const serverTimestamp = () => new Date().toISOString();
export function getFirestore(){ return {}; }
export function doc(db, ...s){ return {path: s.join('/')}; }
export function collection(db, ...s){ return {path: s.join('/')}; }
export const query = r => r, orderBy = () => null, limit = () => null;
export async function getDocs(){ return {docs: [], forEach(){}}; }
export async function getDoc(r){ return snap(r.path); }
const setPath = (o, ks, v) => { for(let i = 0; i < ks.length - 1; i++){ if(typeof o[ks[i]] !== 'object' || o[ks[i]] === null) o[ks[i]] = {}; o = o[ks[i]]; } const k = ks[ks.length - 1];
  if(v === DEL) delete o[k]; else if(v && v.__au) o[k] = [...(o[k] || []), ...v.__au.filter(x => !(o[k] || []).includes(x))]; else if(v && v.__ar) o[k] = (o[k] || []).filter(x => !v.__ar.includes(x)); else o[k] = clone(v); };
const merge = (o, v) => { for(const [k, x] of Object.entries(v)){ if(x && typeof x === 'object' && !Array.isArray(x) && x !== DEL && !x.__au && !x.__ar){ if(typeof o[k] !== 'object' || o[k] === null || Array.isArray(o[k])) o[k] = {}; merge(o[k], x); } else setPath(o, [k], x); } };
export async function setDoc(r, data, opt){ await new Promise(x => setTimeout(x, 5)); DB = load(); if(opt && opt.merge){ DB[r.path] = DB[r.path] || {}; merge(DB[r.path], data); } else { DB[r.path] = {}; merge(DB[r.path], data); } save(r.path); }
export async function updateDoc(r, a, ...rest){ await new Promise(x => setTimeout(x, 5)); DB = load(); if(DB[r.path] === undefined) throw new Error('No document to update');
  if(a instanceof FieldPath || typeof a === 'string'){ const args = [a, ...rest]; for(let i = 0; i < args.length; i += 2){ const ks = args[i] instanceof FieldPath ? args[i].s : String(args[i]).split('.'); setPath(DB[r.path], ks, args[i + 1]); } }
  else for(const [k, v] of Object.entries(a)) setPath(DB[r.path], k.split('.'), v);
  save(r.path); }
export async function deleteDoc(r){ DB = load(); delete DB[r.path]; save(r.path); }
export function onSnapshot(r, a, b, c){ const cb = typeof a === 'function' ? a : b; (ls[r.path] = ls[r.path] || []).push(cb); setTimeout(() => cb(snap(r.path)), 20); return () => { ls[r.path] = ls[r.path].filter(f => f !== cb); }; }
export async function runTransaction(db, fn){ const tx = {get: async r => snap(r.path), set: (r, d, o) => setDoc(r, d, o), update: (r, ...x) => updateDoc(r, ...x)}; return fn(tx); }
