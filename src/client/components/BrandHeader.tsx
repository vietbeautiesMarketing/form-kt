import { useState } from 'react';

export function BrandHeader() {
  const [logoError, setLogoError] = useState(false);

  return (
    <div className="overflow-hidden rounded-xl border border-[#F2D6C8] bg-white shadow-xs">
      {!logoError ? (
        <div className="flex items-center justify-center bg-white px-6 py-5">
          <img
            src="/logo.png"
            alt="Miyako Home by vietbeauties"
            className="max-h-24 w-auto object-contain"
            onError={() => setLogoError(true)}
          />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center bg-white px-6 py-6 text-center">
          <div className="text-3xl font-bold tracking-tight text-[#E86F33] sm:text-4xl">
            Miyako Home
          </div>
          <div className="mt-1 text-sm font-semibold tracking-wide text-[#E86F33]/90">
            by vietbeauties
          </div>
        </div>
      )}
    </div>
  );
}
