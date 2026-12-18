import {
  Animated,
  PanResponder,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';

export type SheetSnap = 'peek' | 'half' | 'tall';

export interface BottomSheetProps {
  children: ReactNode;
  onSnap?: (snap: SheetSnap) => void;
  snapRequest?: SheetSnap | null;
  onSnapHandled?: () => void;
  bottomInset: number;
}

const PEEK_RATIO = 0.16;
const HALF_RATIO = 0.52;
const TALL_RATIO = 0.86;

function createDragResponder(value: Animated.Value, heights: Record<SheetSnap, number>, settle: (height: number) => void) {
  let origin = heights.peek;
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_e, gs) => Math.abs(gs.dy) > 4,
    onPanResponderGrant: () => value.stopAnimation(height => { origin = height; }),
    onPanResponderMove: (_e, gs) => value.setValue(Math.min(heights.tall, Math.max(heights.peek, origin - gs.dy))),
    onPanResponderRelease: (_e, gs) => settle(origin - gs.dy),
    onPanResponderTerminate: (_e, gs) => settle(origin - gs.dy),
  });
}

export default function BottomSheet({
  children,
  onSnap,
  snapRequest,
  onSnapHandled,
  bottomInset,
}: BottomSheetProps) {
  const { height: windowH } = useWindowDimensions();
  const maxH = Math.max(240, windowH - bottomInset);

  const heights = useMemo(
    () => ({
      peek: Math.round(maxH * PEEK_RATIO),
      half: Math.round(maxH * HALF_RATIO),
      tall: Math.round(maxH * TALL_RATIO),
    }),
    [maxH]
  );

  const [heightValue] = useState(() => new Animated.Value(heights.peek));

  const nearest = (h: number): SheetSnap => {
    let best: SheetSnap = 'peek';
    let bestDiff = Infinity;
    (Object.keys(heights) as SheetSnap[]).forEach((key) => {
      const diff = Math.abs(heights[key] - h);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = key;
      }
    });
    return best;
  };

  const springTo = (snap: SheetSnap, fire = true) => {
    const target = heights[snap];
    if (!isFinite(target) || target <= 0) return;
    Animated.spring(heightValue, {
      toValue: target,
      useNativeDriver: false,
      bounciness: 0,
      speed: 16,
    }).start(() => {
      if (fire) onSnap?.(snap);
    });
  };

  useEffect(() => {
    if (snapRequest) {
      springTo(snapRequest);
      onSnapHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapRequest, heights.peek]);


  const panResponder = useMemo(
    () => createDragResponder(heightValue, heights, dy => springTo(nearest(dy))),
    // Keep the same responder throughout a gesture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [heights, heightValue]
  );

  return (
    <View style={[styles.outer, { height: maxH }]} pointerEvents="box-none">
      <Animated.View
        style={[
          styles.sheet,
          { height: heightValue, paddingBottom: Math.max(12, bottomInset * 0.15) },
        ]}
      >
        <View {...panResponder.panHandlers} style={styles.handleZone}>
          <View style={styles.handleBar} />
        </View>
        <View style={styles.content}>{children}</View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
    elevation: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
  },
  handleZone: {
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleBar: {
    width: 44,
    height: 5,
    borderRadius: 4,
    backgroundColor: '#CAC4D0',
  },
  content: {
    flex: 1,
    overflow: 'hidden',
  },
});
