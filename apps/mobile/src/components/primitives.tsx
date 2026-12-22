import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Animated,
  Easing,
  Image,
  Modal,
  Pressable,
  Text,
  View,
} from 'react-native';
import Reanimated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { MOTION } from '../theme';
import type { PressableProps, StyleProp, TextStyle, ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import type { Styles } from '../styles';
import type { ViewMode } from '../types';

// Shared button: label + pressed/disabled dimming, styles passed in.
export function Button({
  label,
  textStyle,
  pressedStyle,
  style,
  disabled,
  children,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  label?: ReactNode;
  textStyle?: StyleProp<TextStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <Pressable
      // Compact visuals, full target: callers can override via hitSlop.
      hitSlop={6}
      {...rest}
      disabled={disabled}
      style={({ pressed }) => [style, (pressed || disabled) && pressedStyle]}
    >
      {label !== undefined ? <Text style={textStyle}>{label}</Text> : children}
    </Pressable>
  );
}

// Shared selectable chip (integration options).
export function Chip({
  label,
  selected,
  disabled,
  onPress,
  styles,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled: !!disabled }}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipOn,
        (pressed || disabled) && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

// Shared modal shell: same presentation for every dialog.
export function AppModal({
  visible,
  onRequestClose,
  children,
}: {
  visible: boolean;
  onRequestClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onRequestClose}
    >
      {children}
    </Modal>
  );
}

export function Toggle({
  on,
  onPress,
  styles,
  disabled,
}: {
  on: boolean;
  onPress: () => void;
  styles: Styles;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={{ top: 11, bottom: 11, left: 8, right: 8 }}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      style={[styles.toggle, on && styles.toggleOn, disabled && styles.pressed]}
    >
      <View style={[styles.toggleKnob, on && styles.toggleKnobOn]} />
    </Pressable>
  );
}

/** Done/total bar; springs to its new value (instant if reduce-motion). */
export function ProgressBar({
  done,
  total,
  styles,
  small,
  label,
}: {
  done: number;
  total: number;
  styles: Styles;
  small?: boolean;
  label: string;
}) {
  const fraction = total > 0 ? done / total : 0;
  const reduced = useReducedMotion();
  const anim = useSharedValue(fraction);
  useEffect(() => {
    anim.value = reduced
      ? fraction
      : withSpring(fraction, { damping: 24, stiffness: 180, mass: 0.8 });
  }, [anim, fraction, reduced]);
  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.min(1, Math.max(0, anim.value)) * 100}%`,
  }));
  return (
    <View
      style={[styles.progressTrack, small && styles.progressTrackSmall]}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: done }}
    >
      <Reanimated.View style={[styles.progressFill, fillStyle]} />
    </View>
  );
}

/** Loading skeleton rows for task lists. */
export function TaskSkeleton({ styles, label }: { styles: Styles; label: string }) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(0.45);
  useEffect(() => {
    if (reduced) return;
    pulse.value = withTiming(1, { duration: 700 }, () => {
      pulse.value = withTiming(0.45, { duration: 700 });
    });
  }, [pulse, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Reanimated.View
      style={style}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
    >
      {[0.72, 0.52, 0.62].map((w, i) => (
        <View key={i} style={styles.skeletonRow}>
          <View style={styles.skeletonCheck} />
          <View style={[styles.skeletonLine, { width: `${w * 100}%` }]} />
        </View>
      ))}
    </Reanimated.View>
  );
}

/** Chick empty / all-done state. The mascot lives here and on the FAB. */
export function ChickEmptyState({
  styles,
  title,
  sub,
  hop,
}: {
  styles: Styles;
  title: string;
  sub?: string;
  hop?: boolean;
}) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  useEffect(() => {
    if (!hop || reduced) return;
    y.value = withSpring(-14, { damping: 8, stiffness: 320 }, () => {
      y.value = withSpring(0, { damping: 10, stiffness: 260 });
    });
  }, [hop, reduced, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return (
    <View style={styles.emptyState} accessibilityLabel={sub ? `${title} ${sub}` : title}>
      <Reanimated.View style={style}>
        <Image
          source={require('../../assets/duck.png')}
          style={styles.emptyChick}
          resizeMode="contain"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      </Reanimated.View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {sub ? <Text style={styles.emptySub}>{sub}</Text> : null}
    </View>
  );
}

/** Small ⓘ that opens an explanation dialog; keeps helper text off-screen. */
export function InfoButton({
  styles,
  label,
  onPress,
}: {
  styles: Styles;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.infoBtn, pressed && styles.pressed]}
    >
      <Text style={styles.infoBtnText}>ⓘ</Text>
    </Pressable>
  );
}

export function Section({
  label,
  styles,
  children,
  infoLabel,
  onInfo,
}: {
  label: string;
  styles: Styles;
  children: ReactNode;
  infoLabel?: string;
  onInfo?: () => void;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionLabelRow}>
        <Text style={styles.sectionLabel}>{label}</Text>
        {onInfo ? (
          <InfoButton styles={styles} label={infoLabel ?? label} onPress={onInfo} />
        ) : null}
      </View>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

export function Row({
  title,
  value,
  chevron,
  last,
  onPress,
  right,
  styles,
  infoLabel,
  onInfo,
}: {
  title: string;
  value?: string;
  chevron?: boolean;
  last?: boolean;
  onPress?: () => void;
  right?: ReactNode;
  styles: Styles;
  infoLabel?: string;
  onInfo?: () => void;
}) {
  const content = (
    <>
      <Text style={styles.rowTitle}>{title}</Text>
      {onInfo ? (
        <InfoButton styles={styles} label={infoLabel ?? title} onPress={onInfo} />
      ) : null}
      {right}
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {chevron ? <Text style={styles.chevron}>›</Text> : null}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed }) => [
          styles.row,
          !last && styles.rowDivider,
          pressed && styles.rowPressed,
        ]}
      >
        {content}
      </Pressable>
    );
  }
  return <View style={[styles.row, !last && styles.rowDivider]}>{content}</View>;
}

/** Day = one column, Week = seven columns. Symbol-only toggle icons. */
export function ViewModeIcon({ mode, color }: { mode: ViewMode; color: string }) {
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4.5} width={18} height={17} rx={2} stroke={color} strokeWidth={1.7} />
      <Path d="M3 9.5h18M8 2.5v4M16 2.5v4" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
      {mode === 'day' ? (
        <Path d="M12 13v5" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      ) : (
        <Path d="M6.5 13v5M10.2 13v5M13.8 13v5M17.5 13v5" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
      )}
    </Svg>
  );
}

/** One bottom-right toast; fades/slides in, tap to dismiss. */
export function ToastItem({
  message,
  kind,
  styles,
  onDismiss,
  action,
}: {
  message: string;
  kind: 'success' | 'error';
  styles: Styles;
  onDismiss: () => void;
  action?: { label: string; onPress: () => void };
}) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [anim]);
  return (
    <Animated.View
      style={[
        styles.toast,
        kind === 'error' && styles.toastError,
        {
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
          ],
        },
      ]}
    >
      <Pressable
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLiveRegion={kind === 'error' ? 'assertive' : 'polite'}
        accessibilityLabel={message}
        style={styles.toastInner}
      >
        <View style={styles.toastIcon}>
          <Text style={styles.toastIconText}>{kind === 'error' ? '!' : '✓'}</Text>
        </View>
        <Text style={styles.toastText}>{message}</Text>
        {action ? (
          <Pressable
            onPress={() => {
              action.onPress();
              onDismiss();
            }}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            style={styles.toastAction}
          >
            <Text style={styles.toastActionText}>{action.label}</Text>
          </Pressable>
        ) : (
          <Text style={styles.toastClose}>×</Text>
        )}
      </Pressable>
    </Animated.View>
  );
}
