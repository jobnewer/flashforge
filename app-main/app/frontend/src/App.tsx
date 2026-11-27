import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import BlogRoutes from './blog-routes';
import Index from './pages/Index';
import Build from './pages/Build';
import Project from './pages/Project';
import FullPreview from './pages/FullPreview';
import Templates from './pages/Templates';
import Usage from './pages/Usage';
import Community from './pages/Community';
import Published from './pages/Published';
import AuthCallback from './pages/AuthCallback';
import AuthError from './pages/AuthError';
import LogoutCallbackPage from './pages/LogoutCallbackPage';
import Login from './pages/Login';
import { SessionProvider } from './contexts/SessionContext';
import { ThemeProvider } from './contexts/ThemeContext';
// MODULE_IMPORTS_START
// MODULE_IMPORTS_END

const queryClient = new QueryClient();

const AppRoutes = () => (
  <Routes>
    <Route path="/" element={<Index />} />
    <Route path="/login" element={<Login />} />
    <Route path="/build" element={<Build />} />
    <Route path="/project/:id" element={<Project />} />
    <Route path="/project/:id/preview" element={<FullPreview />} />
    <Route path="/templates" element={<Templates />} />
    <Route path="/usage" element={<Usage />} />
    <Route path="/community" element={<Community />} />
    <Route path="/published" element={<Published />} />
    {/* 公开站点 /s/{slug}/ 由后端直出，前端不注册路由（技术方案 D4） */}
    {/* <Route path="/blog/*" element={<BlogRoutes />} /> */}
    <Route path="/auth/callback" element={<AuthCallback />} />
    <Route path="/auth/error" element={<AuthError />} />
    <Route path="/logout/callback" element={<LogoutCallbackPage />} />
    {/* MODULE_ROUTES_START */}
    {/* MODULE_ROUTES_END */}
  </Routes>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
    <SessionProvider>
      {/* MODULE_PROVIDERS_START */}
      {/* MODULE_PROVIDERS_END */}
      <TooltipProvider>
        <Toaster />
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </TooltipProvider>
    </SessionProvider>
    </ThemeProvider>
    {/* MODULE_PROVIDERS_CLOSE */}
  </QueryClientProvider>
);

export default App;
export { AppRoutes };