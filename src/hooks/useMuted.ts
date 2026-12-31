import { useSyncExternalStore } from 'react';
import { sound } from '../audio/SoundEngine';

/** Subscribes to the global mute flag of the procedural sound engine. */
export function useMuted(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const unsubscribe = sound.subscribe(onChange);
      return () => {
        unsubscribe();
      };
    },
    () => sound.isMuted(),
    () => false,
  );
}
