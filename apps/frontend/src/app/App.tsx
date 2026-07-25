import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";

import { HealthPage } from "../features/health/HealthPage.js";

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/health" element={<HealthPage />} />
          <Route path="*" element={<Navigate to="/health" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
