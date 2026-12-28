"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import type { AuthUser } from "@/types/hrms";

interface AuthContextValue {
  user: AuthUser | null;
  needsSetup: boolean;
  companyName: string;
  recycleBinCount: number;
  loading: boolean;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  needsSetup: false,
  companyName: "Torii Minds LLP",
  recycleBinCount: 0,
  loading: true,
  refreshAuth: async () => {},
  logout: async () => {},
});

const PUBLIC_PATHS = ["/login", "/setup"];

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [companyName, setCompanyName] = useState("Torii Minds LLP");
  const [recycleBinCount, setRecycleBinCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const pathname = usePathname();
  const router = useRouter();

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiFetch<{
        needs_setup: boolean;
        user: AuthUser | null;
        company_name: string;
        recycle_bin_count: number;
      }>("/api/auth/me");
      setNeedsSetup(data.needs_setup);
      setUser(data.user);
      setCompanyName(data.company_name || "Torii Minds LLP");
      setRecycleBinCount(data.recycle_bin_count || 0);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth, pathname]);

  useEffect(() => {
    if (loading) return;
    if (needsSetup && pathname !== "/setup") {
      router.replace("/setup");
      return;
    }
    if (!needsSetup && pathname === "/setup") {
      router.replace("/login");
      return;
    }
    if (!needsSetup && user && pathname === "/login") {
      router.replace("/");
      return;
    }
    if (!needsSetup && !user && !PUBLIC_PATHS.includes(pathname)) {
      router.replace("/login");
    }
  }, [loading, needsSetup, user, pathname, router]);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setUser(null);
    router.replace("/login");
  }, [router]);

  return (
    <AuthContext.Provider value={{ user, needsSetup, companyName, recycleBinCount, loading, refreshAuth, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
