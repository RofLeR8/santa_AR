import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sound } from '../audio/SoundEngine';
import {
  SANTA_HEIGHT_DEFAULT,
  SANTA_HEIGHT_MAX,
  SANTA_HEIGHT_MIN,
  SANTA_HEIGHT_STEP,
  formatHeight,
  resolveRequestedMode,
} from '../config';
import { AREngine } from '../ar/AREngine';
import type {
  ActiveARMode,
  CameraErrorCode,
  CameraErrorInfo,
  EnginePhase,
  EngineStatusStep,
  ObservationActivity,
  ObservationState,
  TrackingSource,
} from '../ar/types';
import { useMuted } from '../hooks/useMuted';
import { DemoRoom } from './DemoRoom';
import {
  AlertIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CameraIcon,
  CheckIcon,
  EyeIcon,
  GiftIcon,
  HandTapIcon,
  HomeIcon,
  MinusIcon,
  MoveIcon,
  PlusIcon,
  RefreshIcon,
  RotateLeftIcon,
  RotateRightIcon,
  ShareIcon,
  ShieldIcon,
  SnowflakeIcon,
  SparklesIcon,
  StarGlyph,
  VolumeOffIcon,
  VolumeOnIcon,
} from './Icons';

interface ExperienceProps {
  /** Raw query string, e.g. "?mode=demo". */
  mode: string;
  onExit: () => void;
  onOpenDemo: () => void;
}

const STATUS_COPY: Record<EngineStatusStep, string> = {
  checking: 'Проверяем возможности браузера…',
  camera: 'Открываем камеру…',
  xr: 'Запускаем дополненную реальность…',
  model: 'Дед Мороз уже в пути…',
  ready: 'Готово',
};

const STATUS_ORDER: EngineStatusStep[] = ['checking', 'camera', 'model', 'ready'];
const MODE_LABEL: Record<ActiveARMode, string> = {
  xr: 'WebXR AR',
  camera: 'Камера',
  demo: 'Демо-режим',
};

interface ErrorCopy {
  title: string;
  text: string;
  tips?: string[];
}

function getErrorCopy(code: CameraErrorCode): ErrorCopy {
  switch (code) {
    case 'permission-denied':
      return {
        title: 'Нужен доступ к камере',
        text: 'Без камеры Дед Мороз не увидит твою комнату. Разреши доступ — и всё получится.',
        tips: [
          'Нажми на значок замка или камеры рядом с адресной строкой и выбери «Разрешить».',
          'На iPhone: «Настройки» → Safari → Камера → «Разрешить».',
          'Если страница открыта во встроенном браузере, попробуй открыть её в Safari или Chrome.',
        ],
      };
    case 'insecure':
      return {
        title: 'Нужно защищённое соединение',
        text: 'Камера доступна только по HTTPS. Открой сайт по адресу с https:// — и всё заработает.',
      };
    case 'not-found':
      return {
        title: 'Камера не найдена',
        text: 'На этом устройстве не удалось найти камеру. Попробуй открыть сайт на телефоне или разреши доступ к камере в настройках.',
      };
    case 'busy':
      return {
        title: 'Камера сейчас занята',
        text: 'Кажется, камеру уже использует другое приложение или вкладка. Закрой её и попробуй снова.',
      };
    case 'unsupported':
      return {
        title: 'Браузер не поддерживает камеру',
        text: 'Открой сайт в Safari или Chrome на телефоне — там дополненная реальность заработает.',
      };
    case 'webgl':
      return {
        title: 'Не удалось включить 3D-графику',
        text: 'Обнови браузер или закрой тяжёлые вкладки и попробуй снова. Дед Мороз уже заждался.',
      };
    case 'model-load':
      return {
        title: 'Дед Мороз задержался в пути',
        text: 'Не удалось загрузить 3D-модель. Проверь соединение с интернетом и попробуй ещё раз.',
      };
    default:
      return {
        title: 'Что-то пошло не так',
        text: 'Попробуй обновить страницу. Если не поможет — открой сайт в Safari или Chrome на телефоне.',
      };
  }
}

interface ActivityCopy {
  label: string;
  note: string;
  step: number;
}

const ACTIVITY_COPY: Record<ObservationActivity, ActivityCopy> = {
  beard: {
    label: 'Задумчиво почёсывает бороду',
    note: 'Он занят собой и смотрит вниз — самое время наблюдать со стороны.',
    step: 0,
  },
  gifts: {
    label: 'Достаёт подарки из мешка',
    note: 'Раскладывает свёртки на полу, не поднимая глаз. Не выдай себя!',
    step: 2,
  },
  snow: {
    label: 'Колдует снегопад на ладони',
    note: 'Заколдованный маленьким снегопадом, он не смотрит по сторонам.',
    step: 4,
  },
  look: {
    label: 'Осматривает комнату…',
    note: 'Тише! Он поднял взгляд — не попадись ему на глаза.',
    step: 1,
  },
};

const ACTIVITY_DOTS: readonly ObservationActivity[] = [
  'beard',
  'look',
  'gifts',
  'look',
  'snow',
  'look',
];

function IntroOverlay({
  mode,
  tracking,
  onBegin,
}: {
  mode: ActiveARMode;
  tracking: TrackingSource;
  onBegin: () => void;
}) {
  return (
    <section className="intro" data-testid="intro-overlay" aria-labelledby="intro-title">
      <div className="intro__scrim" />
      <div className="intro__card">
        <div className="intro__ornament" aria-hidden="true">
          <span />
          <StarGlyph />
          <span />
        </div>
        <p className="intro__eyebrow">Ты почти у цели</p>
        <h2 id="intro-title" className="intro__title">
          Дед Мороз где-то рядом
        </h2>
        <p className="intro__lead">Найди свободное место в комнате и наведи туда камеру</p>

        <div className="intro__example" aria-hidden="true">
          <div className="reticle-demo">
            <span className="reticle-demo__ring reticle-demo__ring--one" />
            <span className="reticle-demo__ring reticle-demo__ring--two" />
            <span className="reticle-demo__ring reticle-demo__ring--three" />
            <span className="reticle-demo__dot" />
            <span className="reticle-demo__tap">
              <HandTapIcon size={20} />
            </span>
          </div>
          <span className="intro__example-label">Коснись экрана — и он появится</span>
        </div>

        <ol className="intro__steps">
          <li>
            <span className="intro__step-icon">
              <CameraIcon size={20} />
            </span>
            <span>
              <strong>Наведи камеру на пол</strong>
              <small>Выбери свободный участок, где хватит места для гостя</small>
            </span>
          </li>
          <li>
            <span className="intro__step-icon">
              <HandTapIcon size={20} />
            </span>
            <span>
              <strong>Коснись экрана</strong>
              <small>Дед Мороз появится в комнате в полный рост</small>
            </span>
          </li>
          <li>
            <span className="intro__step-icon">
              <EyeIcon size={20} />
            </span>
            <span>
              <strong>Наблюдай и не попадись на глаза</strong>
              <small>Он занят своими делами, но если заметит камеру — щёлкнет пальцами и растворится в снежном вихре, оставив подарок</small>
            </span>
          </li>
        </ol>

        {mode === 'xr' && (
          <p className="intro__badge">
            <SparklesIcon size={15} />
            WebXR включён: Дед Мороз появится прямо в твоей комнате
          </p>
        )}

        <button
          type="button"
          className="btn btn--primary btn--wide"
          onClick={onBegin}
          data-testid="intro-begin"
        >
          <span>Всё понятно, начать поиск</span>
          <ArrowRightIcon size={20} />
        </button>

        <p className="intro__footnote">
          <ShieldIcon size={14} />
          {tracking === 'xr'
            ? 'Изображение с камеры не покидает твоё устройство'
            : 'Видео с камеры никуда не отправляется и не сохраняется'}
        </p>
      </div>
    </section>
  );
}

function ScanningHint({
  surfaceAvailable,
  mode,
  tracking,
}: {
  surfaceAvailable: boolean;
  mode: ActiveARMode;
  tracking: TrackingSource;
}) {
  const subCopy = surfaceAvailable
    ? 'Выбери свободное место на полу — золотой круг подскажет, куда он встанет'
    : mode === 'xr'
      ? 'Медленно подвигай телефоном, пока на полу не появится золотой круг'
      : tracking === 'orientation'
        ? 'Медленно поводи телефоном по сторонам, пока не появится золотой круг'
        : 'Двигай мышью или свайпай по экрану, чтобы найти свободный участок пола';

  return (
    <div className="scan" data-testid="scan-hint" aria-live="polite">
      <div className={`scan__card ${surfaceAvailable ? 'is-ready' : ''}`}>
        <span className="scan__icon" aria-hidden="true">
          {surfaceAvailable ? <HandTapIcon size={26} /> : <SnowflakeIcon size={26} />}
        </span>
        <span className="scan__text">
          <strong>
            {surfaceAvailable
              ? 'Коснись экрана, чтобы поставить Деда Мороза'
              : 'Наведи камеру на пол'}
          </strong>
          <small>{subCopy}</small>
        </span>
      </div>
    </div>
  );
}

function TuningSheet({
  height,
  moveMode,
  onToggleMove,
  onRotate,
  onHeight,
  onStart,
}: {
  height: number;
  moveMode: boolean;
  onToggleMove: () => void;
  onRotate: (deltaDeg: number) => void;
  onHeight: (delta: number) => void;
  onStart: () => void;
}) {
  const atMin = height <= SANTA_HEIGHT_MIN + 0.001;
  const atMax = height >= SANTA_HEIGHT_MAX - 0.001;

  return (
    <>
      {moveMode && (
        <div className="tuning__move-tip" data-testid="move-tip" role="status">
          <HandTapIcon size={20} />
          <span>Коснись пола в новом месте</span>
        </div>
      )}
      <section className="sheet tuning" data-testid="tuning-panel" aria-labelledby="tuning-title">
        <div className="sheet__handle" aria-hidden="true" />
        <div className="tuning__head">
          <div>
            <h2 id="tuning-title" className="tuning__title">
              Дед Мороз на месте
            </h2>
            <p className="tuning__subtitle">
              {moveMode
                ? 'Выбери новое место на полу'
                : 'Поправь его, если нужно, и начинай наблюдение'}
            </p>
          </div>
          <span className="tuning__chip">
            <CheckIcon size={14} />
            {formatHeight(height)}
          </span>
        </div>

        <div className="tuning__controls">
          <div className="tuning__group">
            <span className="tuning__label">Положение</span>
            <div className="tuning__row">
              <button
                type="button"
                className={`chip-btn chip-btn--grow ${moveMode ? 'is-active' : ''}`}
                onClick={onToggleMove}
                aria-pressed={moveMode}
                data-testid="move-toggle"
              >
                <MoveIcon size={18} />
                <span>{moveMode ? 'Выбираю место…' : 'Переставить'}</span>
              </button>
              <div className="stepper" role="group" aria-label="Поворот">
                <button
                  type="button"
                  className="stepper__btn"
                  onClick={() => onRotate(-15)}
                  aria-label="Повернуть влево"
                  data-testid="rotate-left"
                >
                  <RotateLeftIcon size={20} />
                </button>
                <span className="stepper__caption">Поворот</span>
                <button
                  type="button"
                  className="stepper__btn"
                  onClick={() => onRotate(15)}
                  aria-label="Повернуть вправо"
                  data-testid="rotate-right"
                >
                  <RotateRightIcon size={20} />
                </button>
              </div>
            </div>
          </div>

          <div className="tuning__group">
            <span className="tuning__label">Рост</span>
            <div className="height-ctrl" role="group" aria-label="Рост Деда Мороза">
              <button
                type="button"
                className="height-ctrl__btn"
                onClick={() => onHeight(-SANTA_HEIGHT_STEP)}
                disabled={atMin}
                aria-label="Уменьшить рост"
                data-testid="height-minus"
              >
                <MinusIcon size={20} />
              </button>
              <output className="height-ctrl__value" data-testid="height-value">
                {formatHeight(height)}
              </output>
              <button
                type="button"
                className="height-ctrl__btn"
                onClick={() => onHeight(SANTA_HEIGHT_STEP)}
                disabled={atMax}
                aria-label="Увеличить рост"
                data-testid="height-plus"
              >
                <PlusIcon size={20} />
              </button>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn--primary btn--wide"
          onClick={onStart}
          data-testid="start-observation"
        >
          <EyeIcon size={20} />
          <span>Начать наблюдение</span>
        </button>
      </section>
    </>
  );
}

function ActivityIcon({ activity }: { activity: ObservationActivity }) {
  switch (activity) {
    case 'beard':
      return <SparklesIcon size={20} />;
    case 'gifts':
      return <GiftIcon size={20} />;
    case 'snow':
      return <SnowflakeIcon size={20} />;
    case 'look':
    default:
      return <EyeIcon size={20} />;
  }
}

function ObservationHud({ activity }: { activity: ObservationActivity }) {
  const copy = ACTIVITY_COPY[activity];
  const isLook = activity === 'look';
  return (
    <div className="hud" data-testid="observation-hud" aria-live="polite">
      <div
        className={`hud__card ${isLook ? 'hud__card--look' : 'hud__card--busy'}`}
        data-testid="observation-activity"
        data-activity={activity}
      >
        <div className="hud__row">
          <span className="hud__eye" aria-hidden="true">
            <ActivityIcon activity={activity} />
          </span>
          <span className="hud__copy">
            <span className="hud__eyebrow">
              {isLook ? 'Осторожно' : 'Дед Мороз занят'}
            </span>
            <span className="hud__status">{copy.label}</span>
          </span>
          <span className="hud__dots" aria-hidden="true">
            {ACTIVITY_DOTS.map((step, index) => (
              <i
                key={`${step}-${index}`}
                className={`${index === copy.step ? 'is-active' : ''} ${
                  step === 'look' ? 'is-look' : ''
                }`}
              />
            ))}
          </span>
        </div>
        <p className="hud__note">{copy.note}</p>
      </div>
    </div>
  );
}

function NoticedCaption({ casting }: { casting: boolean }) {
  return (
    <>
      {!casting && <div className="flash" aria-hidden="true" />}
      <div
        className={`caption ${casting ? 'caption--cast' : ''}`}
        data-testid={casting ? 'casting-caption' : 'noticed-caption'}
        role="status"
        aria-live="assertive"
      >
        <span className="caption__burst" aria-hidden="true" />
        <span className="caption__text">
          {casting ? 'Он щёлкает пальцами — снежный вихрь закручивается!' : 'Он тебя заметил!'}
        </span>
        <span className="caption__sub">
          {casting
            ? 'Смотри — он вот-вот растворится в нём!'
            : 'Ты попался ему на глаза. Кажется, он что-то задумал…'}
        </span>
      </div>
    </>
  );
}

function FinaleOverlay({
  onRestart,
  onShare,
  onHome,
}: {
  onRestart: () => void;
  onShare: () => void;
  onHome: () => void;
}) {
  return (
    <section className="finale" data-testid="finale" aria-labelledby="finale-title">
      <div className="finale__top" aria-hidden="true">
        <SnowflakeIcon size={18} />
        <span>Волшебство случилось</span>
        <SnowflakeIcon size={18} />
      </div>
      <div className="sheet finale__card">
        <div className="finale__gift" aria-hidden="true">
          <GiftIcon size={26} />
        </div>
        <h2 id="finale-title" className="finale__title">
          Снежное волшебство!
        </h2>
        <p className="finale__text">
          Дед Мороз всё-таки заметил тебя и растворился в снежном вихре. Но он оставил подарок —
          обернись и посмотри на пол рядом с собой.
        </p>
        <button
          type="button"
          className="btn btn--primary btn--wide"
          onClick={onRestart}
          data-testid="restart"
        >
          <RefreshIcon size={20} />
          <span>Поймать ещё раз</span>
        </button>
        <div className="finale__secondary">
          <button type="button" className="btn btn--ghost" onClick={onShare} data-testid="share">
            <ShareIcon size={18} />
            <span>Поделиться</span>
          </button>
          <button type="button" className="btn btn--ghost" onClick={onHome} data-testid="to-home">
            <HomeIcon size={18} />
            <span>На главную</span>
          </button>
        </div>
      </div>
    </section>
  );
}

function ErrorOverlay({
  error,
  onRetry,
  onHome,
  onDemo,
}: {
  error: CameraErrorInfo;
  onRetry: () => void;
  onHome: () => void;
  onDemo: () => void;
}) {
  const copy = getErrorCopy(error.code);
  return (
    <section className="error" data-testid="error-panel" role="alert">
      <div className="error__card">
        <div className="error__icon" aria-hidden="true">
          <AlertIcon size={30} />
        </div>
        <h2 className="error__title">{copy.title}</h2>
        <p className="error__text">{copy.text}</p>
        {copy.tips && (
          <ul className="error__tips">
            {copy.tips.map((tip, index) => (
              <li key={index}>
                <span>{index + 1}</span>
                {tip}
              </li>
            ))}
          </ul>
        )}
        <div className="error__actions">
          <button type="button" className="btn btn--primary btn--wide" onClick={onRetry} data-testid="retry">
            <RefreshIcon size={20} />
            <span>Попробовать снова</span>
          </button>
          <button type="button" className="btn btn--ghost btn--wide" onClick={onDemo} data-testid="error-demo">
            <SparklesIcon size={18} />
            <span>Посмотреть демо-режим</span>
          </button>
          <button type="button" className="error__home" onClick={onHome}>
            <ArrowLeftIcon size={16} />
            На главную
          </button>
        </div>
      </div>
    </section>
  );
}

function LoadingOverlay({ status, mode }: { status: EngineStatusStep; mode: string }) {
  const isDemo = mode === 'demo';
  const activeIndex = isDemo
    ? status === 'checking'
      ? 0
      : status === 'model'
        ? 1
        : 2
    : Math.max(0, STATUS_ORDER.indexOf(status));
  const steps = isDemo ? ['Готовим комнату', 'Приглашаем Деда Мороза', 'Почти готово'] : null;

  return (
    <section className="loading" data-testid="loading" role="status" aria-live="polite">
      <div className="loading__ring" aria-hidden="true">
        <SnowflakeIcon size={34} />
      </div>
      <p className="loading__title">Готовим волшебство…</p>
      <p className="loading__status">{isDemo && steps ? steps[Math.min(activeIndex, 2)] : STATUS_COPY[status]}</p>
      {!isDemo && (
        <div className="loading__steps" aria-hidden="true">
          {STATUS_ORDER.map((step, index) => (
            <span
              key={step}
              className={`loading__dot ${index < activeIndex ? 'is-done' : ''} ${
                index === activeIndex ? 'is-active' : ''
              }`}
            />
          ))}
        </div>
      )}
      <p className="loading__note">
        <ShieldIcon size={14} />
        Камера понадобится только для того, чтобы увидеть Деда Мороза в твоей комнате
      </p>
    </section>
  );
}

export function Experience({ mode: rawMode, onExit, onOpenDemo }: ExperienceProps) {
  const [mode] = useState(() => resolveRequestedMode(rawMode));
  const engineRef = useRef<AREngine | null>(null);
  const toastTimer = useRef<number | null>(null);

  const [status, setStatus] = useState<EngineStatusStep>('checking');
  const [activeMode, setActiveMode] = useState<ActiveARMode | null>(null);
  const [phase, setPhase] = useState<EnginePhase>('starting');
  const [error, setError] = useState<CameraErrorInfo | null>(null);
  const [surface, setSurface] = useState(false);
  const [activity, setActivity] = useState<ObservationActivity>('beard');
  const [tracking, setTracking] = useState<TrackingSource>('touch');
  const [height, setHeight] = useState(SANTA_HEIGHT_DEFAULT);
  const [moveMode, setMoveMode] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const muted = useMuted();

  useEffect(() => {
    const engine = new AREngine({
      mode,
      events: {
        onStatus: (step) => setStatus(step),
        onReady: (info) => {
          setActiveMode(info.mode);
          setTracking(info.tracking);
          setStatus('ready');
        },
        onPhase: (next) => {
          setPhase(next);
          // Every transition out of (or within) tuning ends the reposition mode.
          setMoveMode(false);
        },
        onError: (info) => setError(info),
        onObservation: (state: ObservationState) => setActivity(state.activity),
        onSurface: (available) => setSurface(available),
        onTrackingSource: (source) => setTracking(source),
      },
    });
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      engine.dispose();
    };
  }, [mode]);

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const handleBegin = useCallback(() => {
    sound.unlock();
    sound.cue('click');
    void engineRef.current?.beginScanning();
  }, []);

  const handleToggleMove = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    sound.cue('click');
    setMoveMode((previous) => {
      const next = !previous;
      engine.setMoveMode(next);
      return next;
    });
  }, []);

  const handleRotate = useCallback((deltaDeg: number) => {
    sound.cue('click');
    engineRef.current?.rotateBy((deltaDeg * Math.PI) / 180);
  }, []);

  const handleHeight = useCallback(
    (delta: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      sound.cue('click');
      const next = engine.setHeight(height + delta);
      setHeight(next);
    },
    [height],
  );

  const handleStartObservation = useCallback(() => {
    engineRef.current?.startObservation();
  }, []);

  const handleRestart = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    sound.cue('click');
    engine.restartRound();
    setHeight(engine.getHeight());
    setMoveMode(false);
  }, []);

  const handleRetry = useCallback(() => {
    sound.cue('click');
    window.location.reload();
  }, []);

  const handleShare = useCallback(async () => {
    sound.cue('click');
    const url = `${window.location.origin}/`;
    const text = 'Я поймал Деда Мороза у себя в комнате! Попробуй и ты — он уже совсем рядом.';
    const shareData = { title: 'Santa AR Experience', text, url };

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share(shareData);
        return;
      } catch (shareError) {
        if ((shareError as { name?: string } | null)?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      showToast('Ссылка скопирована — отправь её друзьям');
    } catch {
      showToast('Скопируй ссылку из адресной строки и поделись с друзьями');
    }
  }, [showToast]);

  const toggleMute = useCallback(() => {
    sound.unlock();
    sound.startAmbient();
    sound.toggleMuted();
  }, []);

  const showTopbar = !!activeMode && !error;
  const showUi = !!activeMode && !error;
  const modeForDisplay: ActiveARMode = activeMode ?? 'camera';

  return (
    <div
      className={`experience experience--${phase}`}
      data-phase={phase}
      data-mode={activeMode ?? 'loading'}
      data-requested-mode={mode}
    >
      {/* The illustrated room lives in <body> below the engine host, so it never
          covers the transparent WebGL layer. */}
      {activeMode === 'demo' && createPortal(<DemoRoom />, document.body)}

      {showTopbar && (
        <header className="topbar">
          <button type="button" className="icon-btn icon-btn--glass" onClick={onExit} aria-label="На главную">
            <ArrowLeftIcon size={20} />
          </button>
          <span className="topbar__pill">
            <i className={`topbar__dot topbar__dot--${modeForDisplay}`} aria-hidden="true" />
            {MODE_LABEL[modeForDisplay]}
          </span>
          <button
            type="button"
            className="icon-btn icon-btn--glass"
            onClick={toggleMute}
            aria-label={muted ? 'Включить звук' : 'Выключить звук'}
            aria-pressed={muted}
          >
            {muted ? <VolumeOffIcon size={20} /> : <VolumeOnIcon size={20} />}
          </button>
        </header>
      )}

      {!activeMode && !error && <LoadingOverlay status={status} mode={rawMode} />}

      {error && (
        <ErrorOverlay
          error={error}
          onRetry={handleRetry}
          onHome={onExit}
          onDemo={onOpenDemo}
        />
      )}

      {showUi && phase === 'intro' && activeMode && (
        <IntroOverlay mode={activeMode} tracking={tracking} onBegin={handleBegin} />
      )}

      {showUi && phase === 'scanning' && activeMode && (
        <ScanningHint surfaceAvailable={surface} mode={activeMode} tracking={tracking} />
      )}

      {showUi && phase === 'tuning' && (
        <TuningSheet
          height={height}
          moveMode={moveMode}
          onToggleMove={handleToggleMove}
          onRotate={handleRotate}
          onHeight={handleHeight}
          onStart={handleStartObservation}
        />
      )}

      {showUi && phase === 'observing' && <ObservationHud activity={activity} />}

      {showUi && phase === 'noticed' && <NoticedCaption casting={false} />}

      {showUi && phase === 'casting' && <NoticedCaption casting />}

      {showUi && phase === 'finale' && (
        <FinaleOverlay onRestart={handleRestart} onShare={handleShare} onHome={onExit} />
      )}

      <div className="toast-region" aria-live="polite">
        {toast && (
          <div className="toast" data-testid="toast" role="status">
            <CheckIcon size={16} />
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
