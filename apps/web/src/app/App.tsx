import { useMemo } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { persistOptions, queryClient } from "../lib/offline.ts";
import { OfflineBanner } from "./OfflineBanner.tsx";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useSession } from "./useSession.ts";
import { LoginPage } from "../features/auth/LoginPage.tsx";
import { ClosetPage } from "../features/closet/ClosetPage.tsx";
import { CategoryPage } from "../features/closet/CategoryPage.tsx";
import { AddGarmentsPage } from "../features/closet/AddGarmentsPage.tsx";
import { GarmentPage } from "../features/closet/GarmentPage.tsx";
import { ArchivedPage } from "../features/closet/ArchivedPage.tsx";
import { ReviewPage } from "../features/closet/ReviewPage.tsx";
import { TripsPage } from "../features/trips/TripsPage.tsx";
import { NewTripPage } from "../features/trips/NewTripPage.tsx";
import { TripPage } from "../features/trips/TripPage.tsx";
import { EvaluatePage } from "../features/evaluate/EvaluatePage.tsx";
import { FavoritesPage } from "../features/favorites/FavoritesPage.tsx";
import { CutoutsPage } from "../features/cutout/CutoutsPage.tsx";
import { EvaluationPage } from "../features/evaluate/EvaluationPage.tsx";
import { OnboardingPage } from "../features/me/OnboardingPage.tsx";
import { ProfilePage } from "../features/me/ProfilePage.tsx";
import { RequireConsent, RequireOnboarding } from "../features/me/RequireOnboarding.tsx";
import { ConsentPage } from "../features/me/ConsentPage.tsx";
import { BodyPhotosPage } from "../features/photos/BodyPhotosPage.tsx";
import { StylePage } from "../features/style/StylePage.tsx";
import { ProbadorPage } from "../features/probador/ProbadorPage.tsx";
import { LikedPage } from "../features/probador/LikedPage.tsx";
import { WeekPage } from "../features/week/WeekPage.tsx";
import { TodayPage } from "../features/rotation/TodayPage.tsx";
import { RotationPage } from "../features/rotation/RotationPage.tsx";
import { StatsPage } from "../features/rotation/StatsPage.tsx";
import { CategoriesPage } from "../features/closet/CategoriesPage.tsx";
import { ChatPage } from "../features/chat/ChatPage.tsx";
import { ShoppingPage } from "../features/shopping/ShoppingPage.tsx";
import { HairPage } from "../features/hair/HairPage.tsx";
import { HairResultPage } from "../features/hair/HairResultPage.tsx";
import { CheckPage, CheckResultPage } from "../features/shopping/CheckPage.tsx";

export function App() {
  const session = useSession();
  const userId = session?.user.id;
  // Memo: el provider se vuelve a suscribir si cambian las opciones.
  const persist = useMemo(() => (userId ? persistOptions(userId) : undefined), [userId]);

  if (session === undefined) {
    return <div className="grid h-full place-items-center text-sm opacity-60">Cargando…</div>;
  }

  const router = (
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
              path="/closet/k/:customId"
              element={
                <RequireOnboarding>
                  <CategoryPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/closet/categories"
              element={
                <RequireOnboarding>
                  <CategoriesPage />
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
              path="/closet/cutouts"
              element={
                <RequireOnboarding>
                  <CutoutsPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/favorites"
              element={
                <RequireOnboarding>
                  <FavoritesPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/evaluate"
              element={
                <RequireOnboarding>
                  <EvaluatePage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/evaluate/:id"
              element={
                <RequireOnboarding>
                  <EvaluationPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/probador"
              element={
                <RequireOnboarding>
                  <ProbadorPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/probador/likes"
              element={
                <RequireOnboarding>
                  <LikedPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/today"
              element={
                <RequireOnboarding>
                  <TodayPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/rotation"
              element={
                <RequireOnboarding>
                  <RotationPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/stats"
              element={
                <RequireOnboarding>
                  <StatsPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/hair"
              element={
                <RequireOnboarding>
                  <HairPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/hair/:id"
              element={
                <RequireOnboarding>
                  <HairResultPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/shopping"
              element={
                <RequireOnboarding>
                  <ShoppingPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/shopping/check"
              element={
                <RequireOnboarding>
                  <CheckPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/shopping/check/:id"
              element={
                <RequireOnboarding>
                  <CheckResultPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/chat"
              element={
                <RequireOnboarding>
                  <ChatPage />
                </RequireOnboarding>
              }
            />
            <Route path="/inspiration" element={<Navigate to="/favorites" replace />} />
            <Route
              path="/week"
              element={
                <RequireOnboarding>
                  <WeekPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/trips"
              element={
                <RequireOnboarding>
                  <TripsPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/trips/new"
              element={
                <RequireOnboarding>
                  <NewTripPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/trips/:id"
              element={
                <RequireOnboarding>
                  <TripPage />
                </RequireOnboarding>
              }
            />
            <Route
              path="/closet/review"
              element={
                <RequireOnboarding>
                  <ReviewPage />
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
  );

  // Con sesión, el caché se guarda en el equipo y el clóset abre sin red (1.15).
  return persist ? (
    <PersistQueryClientProvider client={queryClient} persistOptions={persist}>
      <OfflineBanner />
      {router}
    </PersistQueryClientProvider>
  ) : (
    <QueryClientProvider client={queryClient}>{router}</QueryClientProvider>
  );
}
