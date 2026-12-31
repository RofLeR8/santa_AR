import { useEffect, useMemo } from 'react';
import { sound } from '../audio/SoundEngine';
import { useMuted } from '../hooks/useMuted';
import { Snowfall } from './Snowfall';
import { WinterScene } from './WinterScene';
import {
  ArrowRightIcon,
  ShieldIcon,
  StarGlyph,
  VolumeOffIcon,
  VolumeOnIcon,
} from './Icons';

interface HomeScreenProps {
  onStart: () => void;
  onDemo: () => void;
}

function makeStars(count: number): Array<{ x: number; y: number; size: number; alpha: number; delay: number; duration: number }> {
  // Small deterministic PRNG so the sky is stable between renders.
  let seed = 20261231;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => ({
    x: random() * 100,
    y: random() * 62,
    size: 1 + random() * 1.9,
    alpha: 0.35 + random() * 0.6,
    delay: random() * 5,
    duration: 2.8 + random() * 4.2,
  }));
}

export function HomeScreen({ onStart, onDemo }: HomeScreenProps) {
  const muted = useMuted();
  const stars = useMemo(() => makeStars(78), []);

  // Warm the 3D model while the visitor reads the landing copy, so the AR
  // experience opens almost instantly after the tap. The loader is imported
  // lazily so Three.js stays out of the landing bundle.
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void import('../ar/santaModel')
        .then((module) => {
          if (!cancelled) module.prefetchSantaModel(0);
        })
        .catch(() => {
          // Prefetching is best-effort; the engine loads the model itself.
        });
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const handleStart = () => {
    // The click is a user gesture: unlock audio and start the winter ambience.
    sound.unlock();
    sound.startAmbient();
    sound.cue('click');
    onStart();
  };

  const handleDemo = () => {
    sound.unlock();
    sound.startAmbient();
    onDemo();
  };

  return (
    <div className="home">
      <div className="home__backdrop" aria-hidden="true">
        <div className="home__aurora home__aurora--one" />
        <div className="home__aurora home__aurora--two" />
        <div className="home__stars">
          {stars.map((star, index) => (
            <span
              key={index}
              className="home__star"
              style={{
                left: `${star.x}%`,
                top: `${star.y}%`,
                width: `${star.size}px`,
                height: `${star.size}px`,
                opacity: star.alpha,
                animationDelay: `${star.delay}s`,
                animationDuration: `${star.duration}s`,
              }}
            />
          ))}
        </div>
        <div className="home__moon" />
        <WinterScene className="home__scene" />
        <Snowfall className="home__snow" density={78} />
        <div className="home__vignette" />
      </div>

      <header className="home__header">
        <div className="brand" aria-label="Santa AR Experience">
          <StarGlyph className="brand__star" />
          <span className="brand__name">Santa AR</span>
          <span className="brand__tag">Experience</span>
        </div>
        <button
          type="button"
          className="icon-btn icon-btn--glass"
          onClick={() => {
            sound.unlock();
            sound.startAmbient();
            sound.toggleMuted();
          }}
          aria-label={muted ? 'Включить звук' : 'Выключить звук'}
          aria-pressed={muted}
        >
          {muted ? <VolumeOffIcon size={20} /> : <VolumeOnIcon size={20} />}
        </button>
      </header>

      <main className="home__main">
        <p className="home__eyebrow">
          <span className="home__eyebrow-line" />
          Дополненная реальность
          <span className="home__eyebrow-line" />
        </p>

        <h1 className="home__title">
          <span>Он уже</span>
          <em>совсем рядом</em>
        </h1>

        <p className="home__lead">Говорят, сегодня ночью он заглянет к тебе в гости...</p>

        <div className="home__hero" aria-hidden="true">
          <div className="home__hero-halo" />
          <div className="home__hero-ring" />
          <img
            className="home__hero-img"
            src="/images/santa-hero.webp"
            alt=""
            width={800}
            height={600}
            draggable={false}
          />
          <div className="home__hero-ground" />
        </div>

        <div className="home__actions">
          <button type="button" className="btn btn--primary btn--cta" onClick={handleStart}>
            <span>Поймать Деда Мороза</span>
            <span className="btn__arrow" aria-hidden="true">
              <ArrowRightIcon size={22} />
            </span>
          </button>
          <p className="home__privacy">
            <ShieldIcon size={14} />
            Камера работает только на твоём устройстве
          </p>
        </div>
      </main>

      <footer className="home__footer">
        <span className="home__footer-note">Работает прямо в браузере · без установки</span>
        <button type="button" className="home__demo-link" onClick={handleDemo}>
          Посмотреть демо
          <ArrowRightIcon size={15} />
        </button>
      </footer>
    </div>
  );
}
