import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Providers } from "./context/Providers";
import { useAuth } from "./context/AuthContext";
import LandingPage from "./pages/Landing";
import LoginPage from "./pages/Login";
import SignupPage from "./pages/Signup";
import SetupProfilePage from "./pages/SetupProfile";
import LeaderboardPage from "./pages/Leaderboard";
import LeaderboardYieldPage from "./pages/LeaderboardYield";
import LeaderboardPredictionsPage from "./pages/LeaderboardPredictions";
import MyPage from "./pages/MyPage";
import MyVerticalsPage from "./pages/MyVerticals";
import MySubscriptionsPage from "./pages/MySubscriptions";
import CreatorProfilePage from "./pages/CreatorProfile";
import SetupDataSourcePage from "./pages/SetupDataSource";

/** Redirects non-creators away from creator-only routes. */
function CreatorRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "CREATOR") return <Navigate to="/my-page" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <BrowserRouter>
      <Providers>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/setup-profile" element={<SetupProfilePage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/leaderboard/yield" element={<LeaderboardYieldPage />} />
          <Route path="/leaderboard/predictions" element={<LeaderboardPredictionsPage />} />
          <Route path="/my-page" element={<MyPage />} />
          <Route path="/my/verticals" element={<CreatorRoute><MyVerticalsPage /></CreatorRoute>} />
          <Route path="/my/verticals/setup/:vertical" element={<CreatorRoute><SetupDataSourcePage /></CreatorRoute>} />
          <Route path="/my-subscriptions" element={<MySubscriptionsPage />} />
          <Route path="/creator/:username" element={<CreatorProfilePage />} />
        </Routes>
      </Providers>
    </BrowserRouter>
  );
}
