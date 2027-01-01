import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { startTransition, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Spinner, Text, View, XStack, YStack } from 'tamagui';

import { Artwork } from '@/components/ui/artwork';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { MaxContentWidth } from '@/constants/theme';
import {
  fetchRadioClasses,
  fetchRecommendedRadios,
  type RadioCategory,
  type RadioStation,
} from '@/features/radio/radio-api';
import { useDockContentInset } from '@/hooks/use-dock-inset';
import { usePalette } from '@/hooks/use-palette';

const RADIO_TABS = [
  { value: 'recommend', label: '推荐电台' },
  { value: 'class', label: '电台分类' },
] as const;

type RadioTab = (typeof RADIO_TABS)[number]['value'];

export default function RadioScreen() {
  const palette = usePalette();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dockInset = useDockContentInset();
  const { width } = useWindowDimensions();

  const [tab, setTab] = useState<RadioTab>('recommend');
  const [recommended, setRecommended] = useState<RadioStation[]>([]);
  const [classes, setClasses] = useState<RadioCategory[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const requestIdRef = useRef(0);

  const contentWidth = Math.min(width, MaxContentWidth);
  const cardWidth = Math.floor((contentWidth - 32 - 12) / 2);

  async function loadData(refresh: boolean) {
    const requestId = ++requestIdRef.current;
    if (refresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMsg('');

    try {
      const [radios, categories] = await Promise.all([
        fetchRecommendedRadios(),
        fetchRadioClasses(),
      ]);
      if (requestId !== requestIdRef.current) {
        return;
      }
      setRecommended(radios);
      setClasses(categories);
      setCategoryId((current) =>
        current && categories.some((category) => category.id === current)
          ? current
          : (categories[0]?.id ?? '')
      );
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return;
      }
      setErrorMsg(error instanceof Error ? error.message : '电台加载失败');
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    Promise.all([fetchRecommendedRadios(), fetchRadioClasses()])
      .then(([radios, categories]) => {
        if (requestId !== requestIdRef.current) {
          return;
        }
        startTransition(() => {
          setRecommended(radios);
          setClasses(categories);
          setCategoryId(categories[0]?.id ?? '');
          setErrorMsg('');
          setLoading(false);
        });
      })
      .catch((error) => {
        if (requestId !== requestIdRef.current) {
          return;
        }
        setErrorMsg(error instanceof Error ? error.message : '电台加载失败');
        setLoading(false);
      });
  }, []);

  const selectedCategory = classes.find((category) => category.id === categoryId) ?? classes[0];
  const stations = tab === 'recommend' ? recommended : (selectedCategory?.stations ?? []);

  function openStation(station: RadioStation) {
    router.push({
      pathname: '/fm/[id]',
      params: {
        id: station.id,
        name: station.name,
        cover: station.coverUrl ?? '',
      },
    });
  }

  function renderStation(station: RadioStation) {
    return (
      <YStack
        width={cardWidth}
        gap={8}
        transition="quickest"
        pressStyle={{ opacity: 0.7, scale: 0.985 }}
        onPress={() => openStation(station)}>
        <Artwork uri={station.coverUrl} radius={16} />
        <YStack gap={2} paddingHorizontal={2}>
          <Text color={palette.text} fontSize={14} fontWeight="600" numberOfLines={1}>
            {station.name}
          </Text>
          <Text color={palette.textTertiary} fontSize={11.5} numberOfLines={1}>
            {station.description || station.className || '电台'}
          </Text>
        </YStack>
      </YStack>
    );
  }

  const failedInitial = !loading && errorMsg && !recommended.length && !classes.length;

  return (
    <View flex={1} backgroundColor={palette.background}>
      <YStack flex={1} paddingTop={insets.top + 14} gap={14}>
        <YStack
          alignSelf="center"
          width="100%"
          maxWidth={MaxContentWidth}
          paddingHorizontal={16}
          gap={14}>
          <Text color={palette.text} fontSize={26} fontWeight="800" letterSpacing={0.3}>
            电台
          </Text>
          <SegmentedControl options={RADIO_TABS} value={tab} onChange={setTab} />
        </YStack>

        {loading ? (
          <YStack flex={1} alignItems="center" justifyContent="center" gap={12}>
            <Spinner size="large" color={palette.accent} />
            <Text color={palette.textTertiary} fontSize={13}>
              正在加载电台
            </Text>
          </YStack>
        ) : failedInitial ? (
          <YStack flex={1} alignItems="center" justifyContent="center" gap={14} paddingHorizontal={32}>
            <Ionicons name="cloud-offline-outline" size={42} color={palette.textTertiary} />
            <Text color={palette.textSecondary} fontSize={14} textAlign="center">
              {errorMsg || '电台加载失败'}
            </Text>
            <XStack
              height={42}
              paddingHorizontal={24}
              alignItems="center"
              justifyContent="center"
              borderRadius={999}
              backgroundColor={palette.accent}
              transition="quickest"
              pressStyle={{ opacity: 0.8 }}
              onPress={() => void loadData(false)}>
              <Text color={palette.onAccent} fontSize={14} fontWeight="700">
                重新加载
              </Text>
            </XStack>
          </YStack>
        ) : (
          <YStack flex={1} gap={10}>
            {tab === 'class' && classes.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.classChips}>
                {classes.map((category) => {
                  const active = category.id === selectedCategory?.id;
                  return (
                    <XStack
                      key={category.id}
                      height={34}
                      paddingHorizontal={14}
                      alignItems="center"
                      borderRadius={999}
                      backgroundColor={active ? palette.accentSoft : palette.card}
                      borderWidth={StyleSheet.hairlineWidth}
                      borderColor={active ? palette.accentBorder : palette.border}
                      transition="quickest"
                      pressStyle={{ opacity: 0.7 }}
                      onPress={() => setCategoryId(category.id)}>
                      <Text
                        color={active ? palette.accent : palette.textSecondary}
                        fontSize={13}
                        fontWeight={active ? '700' : '500'}>
                        {category.name}
                      </Text>
                    </XStack>
                  );
                })}
              </ScrollView>
            ) : null}

            <FlatList
              key={tab}
              data={stations}
              keyExtractor={(station) => station.id}
              numColumns={2}
              showsVerticalScrollIndicator={false}
              columnWrapperStyle={styles.stationRow}
              contentContainerStyle={{
                paddingHorizontal: 16,
                paddingBottom: dockInset,
                gap: 16,
                flexGrow: stations.length ? undefined : 1,
              }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void loadData(true)}
                  tintColor={palette.accent}
                  colors={[palette.accent]}
                />
              }
              ListEmptyComponent={
                <YStack flex={1} alignItems="center" justifyContent="center" gap={6} paddingVertical={40}>
                  <Ionicons name="radio-outline" size={34} color={palette.textTertiary} />
                  <Text color={palette.textSecondary} fontSize={15} fontWeight="600">
                    暂时没有电台
                  </Text>
                  <Text color={palette.textTertiary} fontSize={12.5}>
                    下拉刷新试试
                  </Text>
                </YStack>
              }
              renderItem={({ item }) => renderStation(item)}
            />
          </YStack>
        )}
      </YStack>
    </View>
  );
}

const styles = StyleSheet.create({
  classChips: {
    paddingHorizontal: 16,
    gap: 8,
  },
  stationRow: {
    gap: 12,
  },
});
