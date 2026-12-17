import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  Firestore,
  setLogLevel,
  memoryLocalCache,
  persistentLocalCache,
  persistentSingleTabManager
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';

const firebaseConfigProd = {
  apiKey: "AIzaSyAuItH8VNFpyCxpFaN27-db-aoWiQg1FMk",
  authDomain: "gymapp-d8ae7.firebaseapp.com",
  projectId: "gymapp-d8ae7",
  storageBucket: "gymapp-d8ae7.firebasestorage.app",
  messagingSenderId: "598913655005",
  appId: "1:598913655005:web:a4b1938a4941a81375fb34",
  measurementId: "G-B4195XMGV3"
};

const firebaseConfigDev = {
  apiKey: "AIzaSyDzsT65yyjzKXoQe-1mzrT5CEWt2HPfF_U",
  authDomain: "gymplanner-dev-574ea.firebaseapp.com",
  projectId: "gymplanner-dev-574ea",
  storageBucket: "gymplanner-dev-574ea.firebasestorage.app",
  messagingSenderId: "720938066838",
  appId: "1:720938066838:web:f2cf176f243cc66af533b7"
};

const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
const isDev =
  hostname === "gymplanner-dev-574ea.web.app" ||
  hostname === "gymplanner-dev-574ea.firebaseapp.com";

const activeConfig = isDev ? firebaseConfigDev : firebaseConfigProd;

console.log(`🔥 Firebase [${isDev ? "DEV" : "PROD"}] -> ${activeConfig.projectId}`);

const app = getApps().length > 0 ? getApps()[0] : initializeApp(activeConfig);

// Evitar falsos errores de conexión WebChannel en entornos con proxy / iframe
setLogLevel('silent');

// Detectar iPad / iPhone (incluyendo iPadOS en modo escritorio: Macintosh + pantalla táctil)
const isAppleTouchDevice = (() => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (platform === 'MacIntel' && maxTouchPoints > 1) ||
    (/Macintosh/i.test(ua) && maxTouchPoints > 1)
  );
})();

let db: Firestore;
try {
  if (isAppleTouchDevice) {
    // En iPadOS/iOS Safari, IndexedDB multi-tab suele bloquear escrituras al suspender la pestaña.
    // Usar caché en memoria + long polling garantiza guardado directo al servidor y visibilidad inmediata entre dispositivos.
    db = initializeFirestore(app, {
      experimentalForceLongPolling: true,
      localCache: memoryLocalCache()
    });
  } else {
    db = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
      localCache: persistentLocalCache({
        tabManager: persistentSingleTabManager({ forceOwnership: true })
      })
    });
  }
} catch {
  try {
    db = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
      localCache: memoryLocalCache()
    });
  } catch {
    db = getFirestore(app);
  }
}

const auth = getAuth(app);

const isProduction = !isDev;

export { app, db, auth, isDev, isProduction };

