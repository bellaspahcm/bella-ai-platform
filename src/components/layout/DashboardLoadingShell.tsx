'use client';

import { Sidebar } from '@/components/layout/sidebar';
import { useUser } from '@/lib/user-context';
import { applyDashboardProductBrand, resetDashboardPresentation, resolveDashboardPresentation } from '@/lib/business-rules/product-presentation-routing';

function PulseBlock({ className }: { className: string }) {
  return <div className={`animate-pulse bg-slate-200/60 dark:bg-slate-800/45 ${className}`} />;
}

export function DashboardRouteLoading() {
  return (
    <div className="flex-1 bg-background/30 p-4 sm:p-6 md:p-10">
      <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-3">
          <PulseBlock className="h-9 w-56 rounded-2xl" />
          <PulseBlock className="h-4 w-72 max-w-full rounded-full" />
        </div>
        <div className="flex flex-wrap gap-3">
          <PulseBlock className="h-12 w-36 rounded-2xl" />
          <PulseBlock className="h-12 w-44 rounded-2xl" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3 xl:grid-cols-4">
        {[1, 2, 3, 4].map((item) => (
          <div key={item} className="rounded-[2rem] border border-white/50 bg-white/55 p-6 shadow-sm dark:border-white/5 dark:bg-slate-900/45">
            <PulseBlock className="mb-8 h-12 w-12 rounded-2xl" />
            <PulseBlock className="mb-3 h-4 w-32 rounded-full" />
            <PulseBlock className="h-8 w-20 rounded-xl" />
          </div>
        ))}
      </div>

      <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2 rounded-[2.5rem] border border-white/50 bg-white/55 p-6 shadow-sm dark:border-white/5 dark:bg-slate-900/45">
          <div className="mb-6 flex items-center justify-between gap-4">
            <div className="space-y-3">
              <PulseBlock className="h-7 w-64 max-w-full rounded-2xl" />
              <PulseBlock className="h-4 w-48 max-w-full rounded-full" />
            </div>
            <PulseBlock className="hidden h-12 w-32 rounded-2xl sm:block" />
          </div>
          <div className="space-y-4">
            {[1, 2, 3].map((item) => (
              <PulseBlock key={item} className="h-24 rounded-[2rem]" />
            ))}
          </div>
        </div>
        <div className="rounded-[2.5rem] border border-white/50 bg-white/55 p-6 shadow-sm dark:border-white/5 dark:bg-slate-900/45">
          <PulseBlock className="mb-8 h-7 w-40 rounded-2xl" />
          <PulseBlock className="h-64 rounded-[2rem]" />
        </div>
      </div>
    </div>
  );
}

export function DashboardAuthLoadingShell() {
  return (
    <div className="flex min-h-screen bg-background">
      <div className="hidden w-[243px] shrink-0 border-r border-slate-200/50 bg-[#FAFAFA] p-5 lg:block">
        <div className="mx-auto mb-8 h-20 w-20 animate-pulse rounded-[2rem] bg-primary/10" />
        <div className="mb-10 space-y-3">
          <PulseBlock className="mx-auto h-8 w-44 rounded-2xl" />
          <PulseBlock className="mx-auto h-3 w-32 rounded-full" />
        </div>
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((item) => (
            <PulseBlock key={item} className="h-12 rounded-2xl" />
          ))}
        </div>
      </div>
      <main className="flex min-w-0 flex-1 flex-col pt-16 lg:pt-0">
        <DashboardRouteLoading />
      </main>
    </div>
  );
}

import { useState, useEffect, useLayoutEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import InteriorMobileBottomNav from '@/components/interior/InteriorMobileBottomNav';
import {
  isForeignVerticalPathForInterior,
  isInteriorMobileShellPath,
} from '@/products/bella-interior/lib/interior-pwa-navigation';

export function DashboardAuthorizedShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { isLoading, user, tenantSettings: fullTenantSettings, tenantPresentation, product } = useUser();
  const tenantSettings = tenantPresentation ?? fullTenantSettings;
  const presentation = tenantSettings ? resolveDashboardPresentation(tenantSettings, product) : null;
  const [isEmbedded, setIsEmbedded] = useState(false);
  const [mounted, setMounted] = useState(false);

  useLayoutEffect(() => {
    const presentation = tenantSettings ? resolveDashboardPresentation(tenantSettings, product) : null;
    if (isLoading || !user || !tenantSettings || user.tenant_id !== tenantSettings.id || !presentation) {
      resetDashboardPresentation();
      return;
    }
    applyDashboardProductBrand(presentation.brand);
  }, [isLoading, user, tenantSettings, product]);

  useEffect(() => {
    setMounted(true);
    const searchParams = new URLSearchParams(window.location.search);
    const embedded = searchParams.get('embedded') === 'true';
    setIsEmbedded(embedded);

    if (embedded && typeof window !== 'undefined' && window.parent !== window) {
      const sendHeight = () => {
        const height = document.documentElement.scrollHeight;
        window.parent.postMessage({ type: 'resize-iframe', height }, '*');
      };

      sendHeight();
      const handle = requestAnimationFrame(sendHeight);
      const observer = new ResizeObserver(sendHeight);
      observer.observe(document.body);

      return () => {
        cancelAnimationFrame(handle);
        observer.disconnect();
      };
    }
  }, []);

  const resolvedProductKey = product?.productKey ?? presentation?.brand.moduleKey ?? null;
  const shouldRedirectForeignInteriorRoute =
    Boolean(mounted && !isLoading && user && tenantSettings && user.tenant_id === tenantSettings.id)
    && isForeignVerticalPathForInterior(pathname, resolvedProductKey);

  useEffect(() => {
    if (shouldRedirectForeignInteriorRoute) {
      router.replace('/dashboard/interior');
    }
  }, [shouldRedirectForeignInteriorRoute, router]);

  if (!mounted || isLoading || shouldRedirectForeignInteriorRoute) {
    return <DashboardAuthLoadingShell />;
  }

  if (!user || !tenantSettings || user.tenant_id !== tenantSettings.id || !presentation) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-foreground gap-4 text-center" role="alert">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
          Không thể xác định cấu hình sản phẩm của chi nhánh. Vui lòng tải lại trang hoặc đăng nhập lại đúng tài khoản chi nhánh.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold transition-colors cursor-pointer"
          >
            Tải lại trang
          </button>
          <a
            href="/login?logout=true"
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Đăng nhập lại
          </a>
        </div>
      </main>
    );
  }

  if (isEmbedded) {
    return (
      <main className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-hidden bg-transparent">
        {children}
      </main>
    );
  }

  const isInteriorMobileShell = isInteriorMobileShellPath(
    pathname,
    product?.productKey ?? presentation.brand.moduleKey,
  );

  return (
    <div className="dashboard-shell flex h-screen w-full overflow-hidden bg-background">
      <Sidebar />
      <main
        className={`dashboard-main beauty-erp-content flex-1 flex flex-col min-w-0 pt-16 lg:pt-0 max-w-full overflow-y-auto overflow-x-hidden ${
          isInteriorMobileShell ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:pb-0' : ''
        }`}
      >
        {children}
      </main>
      {isInteriorMobileShell && <InteriorMobileBottomNav />}
    </div>
  );
}
