import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  Text,
  View,
} from 'react-native';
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
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      style={[styles.toggle, on && styles.toggleOn, disabled && styles.pressed]}
    >
      <View style={[styles.toggleKnob, on && styles.toggleKnobOn]} />
    </Pressable>
  );
}

/** Done/total bar; width animates smoothly whenever the count changes. */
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
  const anim = useRef(new Animated.Value(fraction)).current;
  useEffect(() => {
    const animation = Animated.timing(anim, {
      toValue: fraction,
      duration: 450,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [anim, fraction]);
  return (
    <View
      style={[styles.progressTrack, small && styles.progressTrackSmall]}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: done }}
    >
      <Animated.View
        style={[
          styles.progressFill,
          {
            width: anim.interpolate({
              inputRange: [0, 1],
              outputRange: ['0%', '100%'],
            }),
          },
        ]}
      />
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
      hitSlop={8}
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
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4.5} width={18} height={17} rx={2} stroke={color} strokeWidth={1.8} />
      <Path d="M3 9.5h18M8 2.5v4M16 2.5v4" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
      {mode === 'day' ? (
        <Path d="M12 13v5" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
      ) : (
        <Path d="M6.5 13v5M10.2 13v5M13.8 13v5M17.5 13v5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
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
}: {
  message: string;
  kind: 'success' | 'error';
  styles: Styles;
  onDismiss: () => void;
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
        <Text style={styles.toastClose}>×</Text>
      </Pressable>
    </Animated.View>
  );
}
