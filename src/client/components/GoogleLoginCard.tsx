import { useEffect, useRef, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import type { AuthUser } from '../../shared/schema';
import { BrandHeader } from './BrandHeader';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              width?: number;
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              locale?: string;
            }
          ) => void;
        };
      };
    };
  }
}

let gsiScriptPromise: Promise<void> | null = null;

function loadGoogleGsiScript(): Promise<void> {
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]'
      );
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('Không tải được Google Sign-In')), {
          once: true,
        });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Không tải được Google Sign-In'));
      document.head.appendChild(script);
    });
  }
  return gsiScriptPromise;
}

interface GoogleLoginCardProps {
  title: string;
  subtitle: string;
  onLoggedIn: (user: AuthUser) => void;
  footerLink?: { label: string; href: string };
}

export function GoogleLoginCard({
  title,
  subtitle,
  onLoggedIn,
  footerLink,
}: GoogleLoginCardProps) {
  const buttonContainerRef = useRef<HTMLDivElement>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [clientId, setClientId] = useState<string>('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/config')
      .then((res) => res.json())
      .then((data: { googleClientId?: string }) => {
        if (!cancelled) {
          setClientId((data.googleClientId || '').trim());
          setLoadingConfig(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Không thể kết nối máy chủ xác thực.');
          setLoadingConfig(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!clientId || !buttonContainerRef.current) return;
    let cancelled = false;

    loadGoogleGsiScript()
      .then(() => {
        if (cancelled || !buttonContainerRef.current || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response.credential) {
              setError('Không nhận được thông tin đăng nhập từ Google.');
              return;
            }
            setError(null);
            setVerifying(true);
            try {
              const res = await fetch('/api/auth/google', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credential: response.credential }),
              });
              const payload = (await res.json()) as { user?: AuthUser; error?: string };
              if (!res.ok || !payload.user) {
                throw new Error(payload.error || 'Đăng nhập Google thất bại');
              }
              onLoggedIn(payload.user);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Lỗi xác thực Google');
            } finally {
              setVerifying(false);
            }
          },
        });

        buttonContainerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(buttonContainerRef.current, {
          theme: 'outline',
          size: 'large',
          width: 280,
          text: 'signin_with',
          locale: 'vi',
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Lỗi tải Google Sign-In');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, onLoggedIn]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FDF4EF] px-4 py-10">
      <div className="w-full max-w-md space-y-4">
        <BrandHeader />
        <div className="overflow-hidden rounded-xl border border-[#F2D6C8] bg-white shadow-xs">
          <div className="h-2 bg-[#E86F33]" />
          <div className="space-y-5 p-6 text-center">
            <div>
              <h1 className="text-xl font-bold text-slate-900">{title}</h1>
              <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>
            </div>

            {loadingConfig ? (
              <div className="py-4">
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#E86F33]" />
              </div>
            ) : !clientId ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-left text-xs text-amber-800">
                <div className="flex items-center gap-2 font-bold">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  Chưa cấu hình Google Client ID
                </div>
                <p className="mt-1">
                  Vui lòng điền <code>GOOGLE_CLIENT_ID</code> vào <code>wrangler.jsonc</code> và
                  deploy lại để bật nút đăng nhập Google.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center space-y-3 py-2">
                <div ref={buttonContainerRef} className="min-h-[44px]" />
                {verifying && (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-[#E86F33]" />
                    Đang xác thực tài khoản Google...
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            {footerLink && (
              <div className="border-t border-slate-100 pt-3">
                <a
                  href={footerLink.href}
                  className="text-xs font-medium text-slate-500 hover:text-[#E86F33]"
                >
                  {footerLink.label}
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
