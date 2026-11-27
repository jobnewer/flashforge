import { useCallback, useEffect, useState } from 'react';
import type { Project, PublishedSite, PublishedVersion } from '@/lib/types';
import { PUBLISH_EVENT, isPublishedProjectId, publishApi } from '@/lib/publish';
import { useProjectStore } from './useProjectStore';

/**
 * 读取单个项目对应的发布站点与版本列表（GET /api/v1/publish/projects/{id}）。
 * `site` 为 null 表示未发布；项目页徽标与发布对话框共用这一入口。
 */
export function usePublishedSite(project: Project | null) {
  const { ready, signedIn } = useProjectStore();
  const [site, setSite] = useState<PublishedSite | null>(null);
  const [versions, setVersions] = useState<PublishedVersion[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(
    async (override?: Project) => {
      const target = override ?? project;
      // 访客项目与未保存到账号的项目不可能有站点，直接视为未发布
      if (!ready || !signedIn || !target || !isPublishedProjectId(target.id)) {
        setSite(null);
        setVersions([]);
        return;
      }
      setLoading(true);
      try {
        const detail = await publishApi.get(target.id);
        setSite(detail?.site ?? null);
        setVersions(detail?.versions ?? []);
      } catch {
        setSite(null);
        setVersions([]);
      } finally {
        setLoading(false);
      }
    },
    [ready, signedIn, project],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const handler = () => {
      void refresh();
    };
    window.addEventListener(PUBLISH_EVENT, handler);
    return () => window.removeEventListener(PUBLISH_EVENT, handler);
  }, [refresh]);

  return { site, versions, loading, refresh, signedIn };
}
