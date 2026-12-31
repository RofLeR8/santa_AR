import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { HomeScreen } from './components/HomeScreen';

const Experience = lazy(() =>
  import('./components/Experience').then((module) => ({ default: module.Experience })),
);

interface RouteState {
  name: 'home' | 'experience';
  search: string;
  key: number;
}

interface HistoryState {
  santaFromHome?: boolean;
}

function isExperiencePath(pathname: string): boolean {
  return pathname === '/experience' || pathname.startsWith('/experience/');
}

function readRoute(key: number): RouteState {
  const experience = isExperiencePath(window.location.pathname);
  return {
    name: experience ? 'experience' : 'home',
    search: experience ? window.location.search : '',
    key,
  };
}

function LoadingScreen() {
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <div className="boot-screen__ring" aria-hidden="true" />
      <p className="boot-screen__text">Зажигаем огоньки…</p>
    </div>
  );
}

export function App() {
  const [route, setRoute] = useState<RouteState>(() => readRoute(0));

  useEffect(() => {
    let counter = 0;
    const onPopState = () => {
      counter += 1;
      setRoute(readRoute(counter));
      window.scrollTo(0, 0);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((url: string, options?: { replace?: boolean; fromHome?: boolean }) => {
    const state: HistoryState = options?.fromHome ? { santaFromHome: true } : {};
    if (options?.replace) window.history.replaceState(state, '', url);
    else window.history.pushState(state, '', url);
    setRoute((previous) => readRoute(previous.key + 1));
  }, []);

  const handleStart = useCallback(() => {
    navigate('/experience', { fromHome: true });
  }, [navigate]);

  const handleDemo = useCallback(() => {
    navigate('/experience?mode=demo', { fromHome: true });
  }, [navigate]);

  const handleExit = useCallback(() => {
    const state = window.history.state as HistoryState | null;
    if (state?.santaFromHome) {
      window.history.back();
    } else {
      navigate('/', { replace: true });
    }
  }, [navigate]);

  const handleOpenDemo = useCallback(() => {
    navigate('/experience?mode=demo', { replace: true });
  }, [navigate]);

  if (route.name === 'home') {
    return <HomeScreen onStart={handleStart} onDemo={handleDemo} />;
  }

  return (
    <Suspense fallback={<LoadingScreen />}>
      <Experience
        key={`${route.search}-${route.key}`}
        mode={route.search}
        onExit={handleExit}
        onOpenDemo={handleOpenDemo}
      />
    </Suspense>
  );
}
