import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useSession } from "./useSession.ts";
import { LoginPage } from "../features/auth/LoginPage.tsx";
import { ClosetPage } from "../features/closet/ClosetPage.tsx";
import { CategoryPage } from "../features/closet/CategoryPage.tsx";
import { AddGarmentsPage } from "../features/closet/AddGarmentsPage.tsx";
import { GarmentPage } from "../features/closet/GarmentPage.tsx";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

export function App() {
  const session = useSession();

  if (session === undefined) {
    return <div className="grid h-full place-items-center text-sm opacity-60">Cargando…</div>;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          {session ? (
            <>
              <Route path="/closet" element={<ClosetPage />} />
              <Route path="/closet/c/:category" element={<CategoryPage />} />
              <Route path="/closet/add" element={<AddGarmentsPage />} />
              <Route path="/closet/g/:id" element={<GarmentPage />} />
              <Route path="*" element={<Navigate to="/closet" replace />} />
            </>
          ) : (
            <Route path="*" element={<LoginPage />} />
          )}
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
