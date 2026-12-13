import React from 'react';

export function AppFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-slate-200/80 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-5 text-xs text-slate-500 sm:flex-row sm:px-6 lg:px-8">
        <p>&copy; {year} ReferVoice. All rights reserved.</p>
        <p>Voice-First Clinical Referral Platform</p>
      </div>
    </footer>
  );
}
