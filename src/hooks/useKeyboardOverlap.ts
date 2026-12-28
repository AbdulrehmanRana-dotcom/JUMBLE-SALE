import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, LayoutChangeEvent, Platform, View } from 'react-native';

/**
 * Computes the exact bottom padding needed so a chat input bar stays
 * clearly visible right above the Android soft keyboard — regardless of
 * whether the installed APK uses edge-to-edge, adjustNothing, or adjustResize.
 *
 * Works immediately via EAS OTA updates without requiring a native APK rebuild.
 */
export function useKeyboardOverlap(extraGap: number = 0) {
  const containerRef = useRef<View>(null);
  const [keyboardPadding, setKeyboardPadding] = useState(0);
  const isKeyboardOpenRef = useRef(false);
  const lastKbScreenYRef = useRef<number | null>(null);
  const lastKbHeightRef = useRef<number>(0);

  const updateOverlap = useCallback(
    (screenY: number | null, kbHeight: number) => {
      if (Platform.OS !== 'android') return;
      if (!isKeyboardOpenRef.current || kbHeight <= 0) {
        setKeyboardPadding(0);
        return;
      }

      if (containerRef.current && typeof containerRef.current.measureInWindow === 'function') {
        containerRef.current.measureInWindow((_x, y, _width, height) => {
          if (!isKeyboardOpenRef.current) {
            setKeyboardPadding(0);
            return;
          }

          if (height > 0 && screenY !== null && screenY > 0) {
            const containerBottom = y + height;
            const overlap = containerBottom - screenY;
            if (overlap > 10) {
              setKeyboardPadding(Math.round(overlap + extraGap));
            } else {
              // Android already resized the window cleanly
              setKeyboardPadding(0);
            }
          } else {
            // Safe fallback if window measurement isn't available yet
            setKeyboardPadding(Math.round(kbHeight + extraGap));
          }
        });
      } else {
        setKeyboardPadding(Math.round(kbHeight + extraGap));
      }
    },
    [extraGap]
  );

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      isKeyboardOpenRef.current = true;
      const screenY = event?.endCoordinates?.screenY ?? null;
      const height = event?.endCoordinates?.height ?? 0;
      lastKbScreenYRef.current = screenY;
      lastKbHeightRef.current = height;

      // Wait briefly so Android finishes any adjustResize pass before measuring
      requestAnimationFrame(() => {
        setTimeout(() => {
          updateOverlap(screenY, height);
        }, 60);
      });
    });

    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      isKeyboardOpenRef.current = false;
      lastKbScreenYRef.current = null;
      lastKbHeightRef.current = 0;
      setKeyboardPadding(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [updateOverlap]);

  const onContainerLayout = useCallback(
    (_event: LayoutChangeEvent) => {
      if (Platform.OS !== 'android' || !isKeyboardOpenRef.current) return;
      if (lastKbHeightRef.current > 0) {
        updateOverlap(lastKbScreenYRef.current, lastKbHeightRef.current);
      }
    },
    [updateOverlap]
  );

  return {
    containerRef,
    keyboardPadding,
    onContainerLayout,
  };
}
