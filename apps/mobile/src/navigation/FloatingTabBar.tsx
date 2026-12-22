import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { BORDER_WIDTH, COLOR, FONT_WEIGHT, MOTION, RADII, SPACING, TAB_BAR, TYPE } from '../theme';

// Floating pill tab bar: dark raised bar hovering above the safe area,
// circular icon buttons, and the selected tab expanded into a white pill
// with icon + label. The white indicator morphs between tabs: its leading
// edge springs fast and its trailing edge lags, so it stretches gooey
// across the gap before settling (reference screenshots).

const GLYPHS: Record<string, string> = {
  TodayTab: '☀',
  CalendarTab: '▦',
  NotesTab: '✎',
  SettingsTab: '⚙',
};

const SPRING = { damping: 22, stiffness: 260, mass: 0.9 } as const;
const EDGE_FAST = { damping: 24, stiffness: 340, mass: 0.9 } as const;
const EDGE_SLOW = { damping: 26, stiffness: 150, mass: 0.9 } as const;

interface Geometry {
  widths: number[];
  lefts: number[];
}

/** Slot widths/positions for a bar of `barWidth` with `focused` expanded. */
function geometry(barWidth: number, count: number, focused: number): Geometry {
  const inner = barWidth - TAB_BAR.padding * 2;
  const gaps = TAB_BAR.gap * (count - 1);
  const circle = Math.max(
    TAB_BAR.minCircle,
    Math.min(TAB_BAR.circle, (inner - gaps - TAB_BAR.minExpanded) / (count - 1)),
  );
  const expanded = Math.max(TAB_BAR.minCircle, inner - gaps - circle * (count - 1));
  const widths = Array.from({ length: count }, (_, i) => (i === focused ? expanded : circle));
  const lefts: number[] = [];
  let x = TAB_BAR.padding;
  for (const w of widths) {
    lefts.push(x);
    x += w + TAB_BAR.gap;
  }
  return { widths, lefts };
}

function TabButton({
  label,
  glyph,
  focused,
  targetWidth,
  accessibilityLabel,
  testID,
  onPress,
  onLongPress,
}: {
  label: string;
  glyph: string;
  focused: boolean;
  targetWidth: number;
  accessibilityLabel?: string;
  testID?: string;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const reduced = useReducedMotion();
  const width = useSharedValue(targetWidth);
  const progress = useSharedValue(focused ? 1 : 0);
  const iconScale = useSharedValue(1);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      width.value = targetWidth;
      progress.value = focused ? 1 : 0;
      return;
    }
    width.value = reduced ? targetWidth : withSpring(targetWidth, SPRING);
    progress.value = reduced
      ? focused
        ? 1
        : 0
      : withSpring(focused ? 1 : 0, SPRING);
    if (focused && !reduced) {
      iconScale.value = withSequence(
        withSpring(1.22, { damping: 10, stiffness: 420 }),
        withSpring(1, { damping: 14, stiffness: 320 }),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, targetWidth, reduced]);

  // Approx label width so it can unfold with the pill instead of popping in.
  const labelWidth = Math.min(SPACING.colossal * 3, label.length * TYPE.bodySmall.fontSize * 0.72 + SPACING.md);

  const buttonStyle = useAnimatedStyle(() => ({ width: width.value }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.value }],
    color: interpolateColor(progress.value, [0, 1], [COLOR.textMuted, COLOR.onTabSelected]),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    width: interpolate(progress.value, [0, 1], [0, labelWidth]),
    transform: [{ translateX: interpolate(progress.value, [0, 1], [-SPACING.md, 0]) }],
  }));

  return (
    <Animated.View style={[styles.buttonWrap, buttonStyle]}>
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={accessibilityLabel ?? label}
        testID={testID}
        onPress={onPress}
        onLongPress={onLongPress}
        style={styles.button}
      >
        <Animated.Text style={[styles.icon, iconStyle]} allowFontScaling={false}>
          {glyph}
        </Animated.Text>
        <Animated.Text
          style={[styles.label, labelStyle]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.4}
        >
          {label}
        </Animated.Text>
      </Pressable>
    </Animated.View>
  );
}

function Circle({ left, width, focused }: { left: number; width: number; focused: boolean }) {
  const reduced = useReducedMotion();
  const x = useSharedValue(left);
  const w = useSharedValue(width);
  const opacity = useSharedValue(focused ? 0 : 1);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      x.value = left;
      w.value = width;
      opacity.value = focused ? 0 : 1;
      return;
    }
    x.value = reduced ? left : withSpring(left, SPRING);
    w.value = reduced ? width : withSpring(width, SPRING);
    opacity.value = reduced
      ? focused
        ? 0
        : 1
      : withTiming(focused ? 0 : 1, { duration: MOTION.fast });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, width, focused, reduced]);

  const style = useAnimatedStyle(() => ({
    left: x.value,
    width: w.value,
    opacity: opacity.value,
  }));
  return <Animated.View pointerEvents="none" style={[styles.circle, style]} />;
}

export function FloatingTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [barWidth, setBarWidth] = useState(0);
  const focusedIndex = state.index;
  const prevIndex = useRef(focusedIndex);
  const indLeft = useSharedValue(0);
  const indRight = useSharedValue(0);
  const indReady = useRef(false);

  const geo = useMemo(
    () => (barWidth > 0 ? geometry(barWidth, state.routes.length, focusedIndex) : null),
    [barWidth, state.routes.length, focusedIndex],
  );

  useEffect(() => {
    if (!geo) return;
    const left = geo.lefts[focusedIndex];
    const right = left + geo.widths[focusedIndex];
    if (!indReady.current || reduced) {
      indReady.current = true;
      indLeft.value = left;
      indRight.value = right;
    } else {
      // Gooey stretch: leading edge races, trailing edge drags behind.
      const movingRight = focusedIndex >= prevIndex.current;
      indLeft.value = withSpring(left, movingRight ? EDGE_SLOW : EDGE_FAST);
      indRight.value = withSpring(right, movingRight ? EDGE_FAST : EDGE_SLOW);
    }
    prevIndex.current = focusedIndex;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, focusedIndex, reduced]);

  const indicatorStyle = useAnimatedStyle(() => ({
    left: indLeft.value,
    width: Math.max(0, indRight.value - indLeft.value),
  }));

  const onLayout = (e: LayoutChangeEvent) => setBarWidth(e.nativeEvent.layout.width);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.outer,
        { paddingBottom: Math.max(insets.bottom, SPACING.sm) + TAB_BAR.bottomGap },
      ]}
    >
      <View style={styles.bar} onLayout={onLayout}>
        {geo
          ? state.routes.map((route, i) => (
              <Circle
                key={route.key}
                left={geo.lefts[i]}
                width={geo.widths[i]}
                focused={i === focusedIndex}
              />
            ))
          : null}
        {geo ? <Animated.View pointerEvents="none" style={[styles.indicator, indicatorStyle]} /> : null}
        <View style={styles.row}>
          {state.routes.map((route, i) => {
            const { options } = descriptors[route.key];
            const focused = i === focusedIndex;
            const label =
              typeof options.tabBarLabel === 'string' ? options.tabBarLabel : route.name;
            const onPress = () => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                navigation.navigate(route.name, route.params);
              }
            };
            const onLongPress = () =>
              navigation.emit({ type: 'tabLongPress', target: route.key });
            return (
              <TabButton
                key={route.key}
                label={label}
                glyph={GLYPHS[route.name] ?? '•'}
                focused={focused}
                targetWidth={geo ? geo.widths[i] : TAB_BAR.circle}
                accessibilityLabel={options.tabBarAccessibilityLabel}
                testID={options.tabBarButtonTestID}
                onPress={onPress}
                onLongPress={onLongPress}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: SPACING.gutter,
  },
  bar: {
    height: TAB_BAR.height,
    borderRadius: RADII.pill,
    backgroundColor: COLOR.surface,
    borderWidth: BORDER_WIDTH.hairline,
    borderColor: COLOR.border,
    padding: TAB_BAR.padding,
    shadowColor: COLOR.background,
    shadowOpacity: 0.55,
    shadowRadius: TAB_BAR.shadowRadius,
    shadowOffset: { width: 0, height: TAB_BAR.shadowOffsetY },
    elevation: 12,
  },
  circle: {
    position: 'absolute',
    top: TAB_BAR.padding,
    height: TAB_BAR.pillHeight,
    borderRadius: RADII.pill,
    backgroundColor: COLOR.surfaceRaised,
  },
  indicator: {
    position: 'absolute',
    top: TAB_BAR.padding,
    height: TAB_BAR.pillHeight,
    borderRadius: RADII.pill,
    backgroundColor: COLOR.tabSelected,
  },
  row: {
    flexDirection: 'row',
    gap: TAB_BAR.gap,
    height: TAB_BAR.pillHeight,
  },
  buttonWrap: { height: TAB_BAR.pillHeight },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    overflow: 'hidden',
  },
  icon: {
    fontSize: TYPE.heading.fontSize,
    lineHeight: TYPE.heading.lineHeight,
    color: COLOR.textMuted,
  },
  label: {
    fontSize: TYPE.bodySmall.fontSize,
    lineHeight: TYPE.bodySmall.lineHeight,
    fontWeight: FONT_WEIGHT.semibold,
    color: COLOR.onTabSelected,
    overflow: 'hidden',
  },
});
