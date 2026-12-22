import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle as SvgCircle, Line, Path, Rect } from 'react-native-svg';
import { BORDER_WIDTH, COLOR, FONT_WEIGHT, MOTION, RADII, SPACING, TAB_BAR, TYPE } from '../theme';

// Floating pill tab bar: dark raised bar hovering above the safe area,
// circular icon buttons, and the selected tab expanded into a white pill
// with icon + label. The white indicator morphs between tabs: its leading
// edge springs fast and its trailing edge lags, so it stretches gooey
// across the gap before settling (reference screenshots).

// Monochrome SVG icons only: text glyphs like ☀ render as colour emoji
// on Android, which broke the black-and-white tab bar.
type TabIconName = 'sun' | 'calendar' | 'notes' | 'settings';
const ICONS: Record<string, TabIconName> = {
  TodayTab: 'sun',
  CalendarTab: 'calendar',
  NotesTab: 'notes',
  SettingsTab: 'settings',
};

function TabIcon({ name, color }: { name: TabIconName; color: string }) {
  const stroke = {
    stroke: color,
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      {name === 'sun' ? (
        <>
          <SvgCircle cx={12} cy={12} r={4} {...stroke} />
          <Path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" {...stroke} />
        </>
      ) : name === 'calendar' ? (
        <>
          <Rect x={4} y={5} width={16} height={15} rx={2} {...stroke} />
          <Path d="M4 10h16M8 3v4M16 3v4" {...stroke} />
          <Line x1={8} y1={14} x2={8} y2={14.01} {...stroke} strokeWidth={2.4} />
          <Line x1={12} y1={14} x2={12} y2={14.01} {...stroke} strokeWidth={2.4} />
          <Line x1={16} y1={14} x2={16} y2={14.01} {...stroke} strokeWidth={2.4} />
        </>
      ) : name === 'notes' ? (
        <>
          <Path d="M6 3h8l4 4v14H6z" {...stroke} />
          <Path d="M14 3v4h4M9 12h6M9 16h6" {...stroke} />
        </>
      ) : (
        <>
          <SvgCircle cx={12} cy={12} r={3.2} {...stroke} />
          <Path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" {...stroke} />
        </>
      )}
    </Svg>
  );
}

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
  icon,
  focused,
  targetWidth,
  accessibilityLabel,
  testID,
  onPress,
  onLongPress,
}: {
  label: string;
  icon: TabIconName;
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
        <Animated.View style={iconStyle}>
          <TabIcon name={icon} color={focused ? COLOR.onTabSelected : COLOR.textMuted} />
        </Animated.View>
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
                icon={ICONS[route.name] ?? 'sun'}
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
  label: {
    fontSize: TYPE.bodySmall.fontSize,
    lineHeight: TYPE.bodySmall.lineHeight,
    fontWeight: FONT_WEIGHT.semibold,
    color: COLOR.onTabSelected,
    overflow: 'hidden',
  },
});
