import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';

import { TrackCollectionScreen } from '@/components/ui/track-collection-screen';
import { fetchRadioSongs } from '@/features/radio/radio-api';

export default function FmScreen() {
  const params = useLocalSearchParams<{ id: string; name?: string; cover?: string }>();
  const fmid = typeof params.id === 'string' ? params.id : '';
  const name = typeof params.name === 'string' && params.name ? params.name : '电台';
  const cover = typeof params.cover === 'string' && params.cover ? params.cover : null;

  const loadPage = useCallback((page: number) => fetchRadioSongs(fmid, page), [fmid]);

  return (
    <TrackCollectionScreen
      collectionKey={`fm-${fmid}`}
      title={name}
      subtitle="电台"
      coverUrl={cover}
      emptyText="这个电台暂时没有歌曲"
      loadPage={loadPage}
    />
  );
}
