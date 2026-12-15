import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useSession } from "./useSession.ts";
import { LoginPage } from "../features/auth/LoginPage.tsx";
import { ClosetPage } from "../features/closet/ClosetPage.tsx";
import { CategoryPage } from "../features/closet/CategoryPage.tsx";
import { AddGarmentsPage } from "../features/closet/AddGarmentsPage.tsx";
import { GarmentPage } from "../features/closet/GarmentPage.tsx";
import { ArchivedPage } from "../features/closet/ArchivedPage.tsx";
import { OnboardingPage } from "../features/me/OnboardingPage.tsx";
import { ProfilePage } from "../features/me/ProfilePage.tsx";
import { RequireConsent, RequireOnboarding } from "../features/me/RequireOnboarding.tsx";
import { ConsentPage } from "../features/me/ConsentPage.tsx";
import { BodyPhotosPage } from "../features/photos/BodyPhotosPage.tsx";
import { StylePage } from "../features/style/StylePage.tsx";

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
              <Route path="/consent" element={<ConsentPage />} />
              <Route
                path="/onboarding"
                element={
                  <RequireConsent>
                    <OnboardingPage />
                  </RequireConsent>
                }
              />
              <Route
                path="/closet"
                element={
                  <RequireOnboarding>
                    <ClosetPage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/closet/c/:category"
                element={
                  <RequireOnboarding>
                    <CategoryPage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/closet/add"
                element={
                  <RequireOnboarding>
                    <AddGarmentsPage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/closet/archived"
                element={
                  <RequireOnboarding>
                    <ArchivedPage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/closet/g/:id"
                element={
                  <RequireOnboarding>
                    <GarmentPage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/me/style"
                element={
                  <RequireOnboarding>
                    <StylePage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/me/photos"
                element={
                  <RequireOnboarding>
                    <BodyPhotosPage />
                  </RequireOnboarding>
                }
              />
              <Route
                path="/me"
                element={
                  <RequireOnboarding>
                    <ProfilePage />
                  </RequireOnboarding>
                }
              />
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
