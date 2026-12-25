/**
 * Style-tab host for the typography family: shows the current style's own panel
 * (src/components/typography/TypographyVNPanel.tsx). Shared: builders do not edit it.
 */
import React from 'react';
import type { LyricStyleConfig } from '../../types/studio';
import { TypographyV1Panel } from './TypographyV1Panel';
import { TypographyV2Panel } from './TypographyV2Panel';
import { TypographyV3Panel } from './TypographyV3Panel';
import { TypographyV4Panel } from './TypographyV4Panel';
import { TypographyV5Panel } from './TypographyV5Panel';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

const PANELS: Record<string, React.FC<Props>> = {
  'typography-v1': TypographyV1Panel,
  'typography-v2': TypographyV2Panel,
  'typography-v3': TypographyV3Panel,
  'typography-v4': TypographyV4Panel,
  'typography-v5': TypographyV5Panel,
};

export const TypographyPanel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const Panel = PANELS[style.animationStyle ?? ''];
  return Panel ? <Panel style={style} onUpdateStyle={onUpdateStyle} /> : null;
};

export default TypographyPanel;
