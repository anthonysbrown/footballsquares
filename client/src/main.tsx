import '@fontsource-variable/saira/index.css';
import '@fontsource/saira-extra-condensed/latin-800.css';
import './style.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { Loading } from './components/ui.tsx';
import { Board } from './pages/Board.tsx';
import { Home } from './pages/Home.tsx';
import { Tv } from './pages/Tv.tsx';

const Admin = lazy(() => import('./admin/Admin.tsx'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/b/:slug" element={<Board />} />
          <Route path="/tv/:slug" element={<Tv />} />
          <Route path="/admin/*" element={<Admin />} />
          <Route path="*" element={<div className="p-10 text-center">Nothing here. <Link className="underline" to="/">See all boards</Link></div>} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
