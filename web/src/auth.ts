export interface GoogleProfile {
  email: string;
  name?: string;
}

interface GoogleIdentity {
  accounts: {
    id: {
      initialize(options: { client_id: string; callback: (response: { credential: string }) => void; auto_select?: boolean; cancel_on_tap_outside?: boolean }): void;
      renderButton(element: HTMLElement, options: { theme: string; size: string; shape: string; text: string; width: number }): void;
      disableAutoSelect(): void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadIdentityScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    const script = existing ?? document.createElement("script");
    const ready = () => (window.google?.accounts?.id ? resolve() : reject(new Error("Google Sign-In โหลดไม่สำเร็จ")));
    script.addEventListener("load", ready, { once: true });
    script.addEventListener("error", () => reject(new Error("เชื่อมต่อ Google Sign-In ไม่ได้")), { once: true });
    if (!existing) {
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      document.head.append(script);
    }
  });
  return scriptPromise;
}

function profileFromToken(token: string): GoogleProfile {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(payload)) as { email?: string; name?: string };
    return { email: claims.email ?? "บัญชี Google", name: claims.name };
  } catch {
    return { email: "บัญชี Google" };
  }
}

export async function renderGoogleSignIn(clientId: string, element: HTMLElement, onToken: (token: string, profile: GoogleProfile) => void) {
  if (!clientId) throw new Error("ยังไม่ได้ตั้งค่า VITE_GOOGLE_CLIENT_ID");
  await loadIdentityScript();
  const identity = window.google!;
  identity.accounts.id.initialize({
    client_id: clientId,
    auto_select: false,
    cancel_on_tap_outside: true,
    callback: ({ credential }) => onToken(credential, profileFromToken(credential)),
  });
  identity.accounts.id.renderButton(element, { theme: "outline", size: "large", shape: "pill", text: "signin_with", width: 220 });
}

export function signOutGoogle() {
  window.google?.accounts.id.disableAutoSelect();
}
