import { useCallback, useEffect, useState } from 'react';
import { projectVersionsApi } from '@/lib/projectVersions';
import type { Project, ProjectFile, ProjectVersion } from '@/lib/types';

export interface VersionPreviewState {
  version: number;
  files: ProjectFile[];
}

/**
 * 项目历史版本状态：列表加载、只读预览、恢复到旧版本。
 * 自动建点在后端（创建项目建 v1、agent done 回写后建点），前端只读。
 * 预览只切换数据源不落盘；恢复返回新的 Project，由调用方 setProject（§7.3 状态流转）。
 */
export function useProjectVersions(project: Project | null) {
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<VersionPreviewState | null>(null);
  const [previewLoadingVersion, setPreviewLoadingVersion] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);

  const refresh = useCallback(
    async (override?: Project) => {
      const target = override ?? project;
      if (!target) {
        setVersions([]);
        return;
      }
      setLoading(true);
      setError('');
      try {
        setVersions(await projectVersionsApi.list(target));
      } catch (loadError) {
        setError((loadError as Error).message || '版本列表加载失败');
      } finally {
        setLoading(false);
      }
    },
    [project],
  );

  // 项目身份或内容变化后重新拉取：Agent 迭代完成回写后，后端已自动建点
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 切换项目时退出预览，避免旧项目的快照混显
  useEffect(() => {
    setPreview(null);
    setPreviewLoadingVersion(null);
  }, [project?.id]);

  const openPreview = useCallback(
    async (version: number) => {
      if (!project) return;
      setPreviewLoadingVersion(version);
      try {
        const detail = await projectVersionsApi.detail(project, version);
        setPreview({ version, files: detail.files });
      } finally {
        setPreviewLoadingVersion(null);
      }
    },
    [project],
  );

  const closePreview = useCallback(() => {
    setPreview(null);
  }, []);

  const restore = useCallback(
    async (version: number): Promise<Project | null> => {
      if (!project) return null;
      setRestoring(true);
      try {
        const result = await projectVersionsApi.restore(project, version);
        setPreview(null);
        await refresh(result.project);
        return result.project;
      } finally {
        setRestoring(false);
      }
    },
    [project, refresh],
  );

  return {
    versions,
    loading,
    error,
    refresh,
    preview,
    previewLoadingVersion,
    openPreview,
    closePreview,
    restoring,
    restore,
  };
}
