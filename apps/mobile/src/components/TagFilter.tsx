import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { tagColorHex } from '../utils/tags';

// Tag filter row (All + registry/orphan tags).
export function TagFilter(props: Pick<YoloDayApp, 'name' | 'tagDefs' | 'tagFilter' | 'setTagFilter' | 'c' | 't' | 'styles' | 'tagCounts' | 'filterTagNames'>) {
  const {
    tagDefs,
    tagFilter,
    setTagFilter,
    c,
    t,
    styles,
    tagCounts,
    filterTagNames,
  } = props;
  return (
    filterTagNames.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.filterScroll}
                  contentContainerStyle={styles.filterRow}
                >
                  <Pressable
                    onPress={() => setTagFilter(null)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: !tagFilter }}
                    style={({ pressed }) => [
                      styles.filterChip,
                      !tagFilter
                        ? { backgroundColor: c.yellow, borderColor: c.yellow }
                        : { backgroundColor: c.card, borderColor: c.border },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        !tagFilter && styles.filterChipTextOn,
                      ]}
                    >
                      {t.allTags}
                    </Text>
                  </Pressable>
                  {filterTagNames.map((tag) => {
                    const hex = tagColorHex(tag, tagDefs);
                    const selected = tagFilter === tag;
                    return (
                      <Pressable
                        key={tag}
                        onPress={() => setTagFilter(tag)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={t.filterByTag.replace('{name}', tag)}
                        style={({ pressed }) => [
                          styles.filterChip,
                          selected
                            ? { backgroundColor: hex, borderColor: hex }
                            : { backgroundColor: `${hex}26`, borderColor: `${hex}59` },
                          pressed && styles.pressed,
                        ]}
                      >
                        <View
                          style={[
                            styles.tagDot,
                            { backgroundColor: selected ? c.onYellow : hex },
                          ]}
                        />
                        <Text
                          style={[
                            styles.filterChipText,
                            selected && styles.filterChipTextOn,
                          ]}
                        >
                          {tag}
                        </Text>
                        <Text
                          style={[
                            styles.filterCount,
                            selected && styles.filterChipTextOn,
                          ]}
                        >
                          {tagCounts.get(tag) ?? 0}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null
  );
}
