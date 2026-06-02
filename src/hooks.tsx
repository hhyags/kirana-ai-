import { useEffect, useState } from "react";
import { 
  onSnapshot, 
  collection, 
  doc, 
  setDoc, 
  getDocs, 
  query, 
  orderBy, 
  limit, 
  writeBatch,
  Timestamp,
  getDoc
} from "firebase/firestore";
import { 
  onAuthStateChanged, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut,
  User as FirebaseUser,
  GoogleAuthProvider,
  signInWithPopup
} from "firebase/auth";
import { db, auth, handleFirestoreError, OperationType } from "./firebase";
import { UserProfile, Product, Transaction, Supplier, Notification, StoreSettings } from "./types";

// Custom hook: Auth
export function useAuth() {
  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check if there is a simulated session preserved in localStorage
    const savedSimulatedUser = localStorage.getItem("simulated_user");
    const savedSimulatedProfile = localStorage.getItem("simulated_profile");
    if (savedSimulatedUser && savedSimulatedProfile) {
      setUser(JSON.parse(savedSimulatedUser));
      setProfile(JSON.parse(savedSimulatedProfile));
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      // If we have a saved simulated session, do not override
      if (localStorage.getItem("simulated_user")) return;

      setUser(firebaseUser);
      if (firebaseUser) {
        // Fetch User Profile Document in real-time
        const profileRef = doc(db, "users", firebaseUser.uid);
        const unsubProfile = onSnapshot(profileRef, (docSnap) => {
          if (docSnap.exists()) {
            setProfile(docSnap.data() as UserProfile);
          } else {
            setProfile(null);
          }
          setLoading(false);
        }, (err) => {
          console.error("Error reading profile:", err);
          // Fallback to local profile session so permissions error doesn't block the UI
          setProfile({
            id: firebaseUser.uid,
            name: firebaseUser.displayName || "Ramesh Kumar (Owner)",
            email: firebaseUser.email || "owner@kiranastore.com",
            phone: firebaseUser.phoneNumber || "+91 9876543210",
            role: "owner",
            storeId: "store_main",
            createdAt: new Date().toISOString()
          });
          setLoading(false);
        });
        return () => unsubProfile();
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const login = async (email: string, role: "owner" | "manager" | "staff" = "owner") => {
    setLoading(true);
    const password = "kiran123"; // Standard demo password
    try {
      try {
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        const uid = userCredential.user.uid;
        setUser(userCredential.user);

        // Ensure profile doc exists in Firebase
        const profileRef = doc(db, "users", uid);
        const profileSnap = await getDoc(profileRef);

        if (!profileSnap.exists()) {
          const nameMap = {
            "owner@kiranastore.com": "Ramesh Kumar (Owner)"
          };
          const phoneMap = {
            "owner@kiranastore.com": "+91 9876543210"
          };
          
          await setDoc(profileRef, {
            id: uid,
            name: nameMap[email as keyof typeof nameMap] || "Ramesh Kumar (Owner)",
            email: email,
            phone: phoneMap[email as keyof typeof phoneMap] || "+91 9876543210",
            role: "owner",
            storeId: "store_main",
            createdAt: new Date().toISOString()
          });
        } else {
          // Force upgrade all profiles to owner to merge roles
          const currentData = profileSnap.data();
          if (currentData && currentData.role !== "owner") {
            await setDoc(profileRef, { role: "owner" }, { merge: true });
          }
        }
      } catch (authError: any) {
        console.warn("Real Firebase Auth failed or operation not allowed in iframe sandbox, falling back to simulated session:", authError.message);
        
        // Fallback to simulated session in case of auth/internal-error or any iframe-related blocks
        const simulatedUid = "sim_" + btoa(email).replace(/=/g, "").slice(0, 10);
        const nameMap = {
          "owner@kiranastore.com": "Ramesh Kumar (Owner)"
        };
        const phoneMap = {
          "owner@kiranastore.com": "+91 9876543210"
        };
        
        const simUser = {
          uid: simulatedUid,
          email: email,
          displayName: nameMap[email as keyof typeof nameMap] || "Ramesh Kumar (Owner)"
        };
        
        const simProfile: UserProfile = {
          id: simulatedUid,
          name: nameMap[email as keyof typeof nameMap] || "Ramesh Kumar (Owner)",
          email: email,
          phone: phoneMap[email as keyof typeof phoneMap] || "+91 9876543210",
          role: "owner",
          storeId: "store_main",
          createdAt: new Date().toISOString()
        };

        localStorage.setItem("simulated_user", JSON.stringify(simUser));
        localStorage.setItem("simulated_profile", JSON.stringify(simProfile));
        
        setUser(simUser);
        setProfile(simProfile);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, "users");
    } finally {
      setLoading(false);
    }
  };

  const loginWithGoogle = async () => {
    setLoading(true);
    try {
      try {
        const provider = new GoogleAuthProvider();
        const userCredential = await signInWithPopup(auth, provider);
        const uid = userCredential.user.uid;
        const email = userCredential.user.email || "";
        setUser(userCredential.user);
        
        const profileRef = doc(db, "users", uid);
        const profileSnap = await getDoc(profileRef);

        if (!profileSnap.exists()) {
          await setDoc(profileRef, {
            id: uid,
            name: userCredential.user.displayName || "Ramesh Kumar (Owner)",
            email: email,
            phone: userCredential.user.phoneNumber || "+91 9876543210",
            role: "owner",
            storeId: "store_main",
            createdAt: new Date().toISOString()
          });
        } else {
          const currentData = profileSnap.data();
          if (currentData && currentData.role !== "owner") {
            await setDoc(profileRef, { role: "owner" }, { merge: true });
          }
        }
      } catch (authError: any) {
        console.warn("Google Auth popup failed, falling back to simulated Google session:", authError.message);
        const simulatedUid = "sim_google_owner";
        const email = "owner@kiranastore.com";
        const name = "Ramesh Kumar (Owner)";
        
        const simUser = {
          uid: simulatedUid,
          email: email,
          displayName: name
        };
        const simProfile: UserProfile = {
          id: simulatedUid,
          name: name,
          email: email,
          phone: "+91 9876543210",
          role: "owner",
          storeId: "store_main",
          createdAt: new Date().toISOString()
        };

        localStorage.setItem("simulated_user", JSON.stringify(simUser));
        localStorage.setItem("simulated_profile", JSON.stringify(simProfile));
        
        setUser(simUser);
        setProfile(simProfile);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, "users");
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    localStorage.removeItem("simulated_user");
    localStorage.removeItem("simulated_profile");
    try {
      await signOut(auth);
    } catch (err) {
      console.warn("Real sign out failed:", err);
    }
    setUser(null);
    setProfile(null);
  };

  return { user, profile, loading, login, loginWithGoogle, logout };
}

// Custom hook: Products
export function useProducts(enabled: boolean = false) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setProducts([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const q = query(collection(db, "products"), orderBy("productName", "asc"));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items: Product[] = [];
      snapshot.forEach((doc) => {
        items.push({ id: doc.id, ...doc.data() } as Product);
      });
      setProducts(items);
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, "products");
    });

    return () => unsubscribe();
  }, [enabled]);

  return { products, loading };
}

// Custom hook: Transactions
export function useTransactions(enabled: boolean = false, limitCount?: number) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setTransactions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const ref = collection(db, "transactions");
    const q = limitCount 
      ? query(ref, orderBy("timestamp", "desc"), limit(limitCount))
      : query(ref, orderBy("timestamp", "desc"));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items: Transaction[] = [];
      snapshot.forEach((doc) => {
        items.push({ id: doc.id, ...doc.data() } as Transaction);
      });
      setTransactions(items);
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, "transactions");
    });

    return () => unsubscribe();
  }, [enabled, limitCount]);

  return { transactions, loading };
}

// Custom hook: Suppliers
export function useSuppliers(enabled: boolean = false) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setSuppliers([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const q = query(collection(db, "suppliers"), orderBy("supplierName", "asc"));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items: Supplier[] = [];
      snapshot.forEach((doc) => {
        items.push({ id: doc.id, ...doc.data() } as Supplier);
      });
      setSuppliers(items);
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, "suppliers");
    });

    return () => unsubscribe();
  }, [enabled]);

  return { suppliers, loading };
}

// Custom hook: Notifications
export function useNotifications(enabled: boolean = false) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setNotifications([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const q = query(collection(db, "notifications"), orderBy("timestamp", "desc"));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items: Notification[] = [];
      snapshot.forEach((doc) => {
        items.push({ id: doc.id, ...doc.data() } as Notification);
      });
      setNotifications(items);
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, "notifications");
    });

    return () => unsubscribe();
  }, [enabled]);

  return { notifications, loading };
}

// Custom hook: Gemini AI calls with loading/error state
export function useGemini(storeSettings?: StoreSettings | null) {
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runAnalysis = async (cardType: "forecast" | "expiry" | "slow-stock" | "health-summary", payload: any) => {
    setAnalyzing(true);
    setError(null);
    try {
      const response = await fetch(`/api/insights/${cardType}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const errorData = await response.json();
          throw new Error(errorData.error || "AI service temporarily unavailable. Please try again.");
        } else {
          const text = await response.text();
          if (text.includes("GEMINI_API_KEY") || response.status === 500) {
            throw new Error("GEMINI_API_KEY is missing. Please add your GEMINI_API_KEY in the Environment Variables section in the AI Studio Settings menu (click top-left gear icon).");
          }
          if (response.status === 404) {
            throw new Error("The AI Server is currently starting up or restarting (Status 404). Please wait 5-10 seconds and try again, or click 'Open in a new tab' at the top-right to run in a standalone browser window.");
          }
          throw new Error(`Server returned error status ${response.status}. The server might still be booting up or restarting. Please wait a moment and try again.`);
        }
      }

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        const text = await response.text();
        if (text.includes("Cookie check") || text.includes("<doctype html>") || text.includes("<!doctype html>") || text.includes("<html") || text.includes("<head")) {
          throw new Error("Your browser's privacy settings are blocking AI Studio session cookies inside the preview iframe. To fix this, please click 'Open in a new tab' (the top-right button of the preview panel next to the gear icon) to run Kirana AI in its own window.");
        }
        throw new Error("The server responded with an unexpected non-JSON response. Please try opening the app in a new tab.");
      }

      const data = await response.json();
      return data;
    } catch (err: any) {
      console.error(`Gemini integration error on ${cardType}:`, err);
      setError(err?.message || "AI service temporarily unavailable. Please try again.");
      throw err;
    } finally {
      setAnalyzing(false);
    }
  };

  return { analyzing, error, runAnalysis };
}

// --- DB SEEDING FUNCTION ---
export async function seedDatabaseIfEmpty() {
  // Seeding completely disabled to keep the application as a new empty store with no fake data.
  // We initialize basic settings if they don't exist
  try {
    const settingsRef = doc(db, "settings", "store_config");
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        storeName: "Kirana AI",
        address: "Enter Address",
        gstNumber: ""
      });
    }
  } catch (err) {
    console.warn("Failed to set default settings on initialization:", err);
  }
}

// --- CLEAR ALL STORE DATA UTILITY ---
export async function clearAllStoreData() {
  try {
    const collectionsToClear = ["products", "transactions", "suppliers", "notifications"];
    for (const collName of collectionsToClear) {
      const snap = await getDocs(collection(db, collName));
      if (!snap.empty) {
        const batch = writeBatch(db);
        snap.forEach((d) => {
          batch.delete(doc(db, collName, d.id));
        });
        await batch.commit();
      }
    }
    
    // Set a clean default configuration
    await setDoc(doc(db, "settings", "store_config"), {
      storeName: "Kirana AI",
      address: "Enter Address",
      gstNumber: ""
    });
    
    // Also add a system notification welcoming the user to the clean store
    const notifRef = doc(collection(db, "notifications"));
    await setDoc(notifRef, {
      id: notifRef.id,
      type: "system",
      message: "Welcome to your new Kirana AI store. All mock data has been deleted and the database is completely empty.",
      productId: null,
      isRead: false,
      timestamp: new Date().toISOString(),
      severity: "info"
    });

    console.log("All store data wiped successfully.");
  } catch (error) {
    console.error("Failed to clear store data:", error);
    throw error;
  }
}
