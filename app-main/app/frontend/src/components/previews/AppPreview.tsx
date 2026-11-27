import type { ProjectKind } from '@/lib/types';
import DashboardPreview from './DashboardPreview';
import StorefrontPreview from './StorefrontPreview';
import LandingPreview from './LandingPreview';
import GamePreview from './GamePreview';
import TrackerPreview from './TrackerPreview';

interface Props {
  kind: ProjectKind;
  name: string;
  accent: string;
  compact?: boolean;
}

export default function AppPreview({ kind, name, accent, compact = false }: Props) {
  switch (kind) {
    case 'dashboard':
      return <DashboardPreview name={name} accent={accent} compact={compact} />;
    case 'storefront':
      return <StorefrontPreview name={name} accent={accent} compact={compact} />;
    case 'landing':
      return <LandingPreview name={name} accent={accent} compact={compact} />;
    case 'game':
      return <GamePreview name={name} accent={accent} compact={compact} />;
    case 'tracker':
      return <TrackerPreview name={name} accent={accent} compact={compact} />;
    default:
      return null;
  }
}