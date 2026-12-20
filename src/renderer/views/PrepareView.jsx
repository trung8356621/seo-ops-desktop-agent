import React from 'react';
import { PrepareShell } from './prepare/v2/PrepareShell';

/**
 * Prepare (Owner-approved Redesign V2, 2026-12-21): Tổng quan + modules in three groups and the cluster websites.
 * The App keeps the Prepare state (tab overview|settings, step = module id), so links from other screens still land
 * on the right module. Earlier full screens stay reachable inside each module ("Công cụ đầy đủ").
 */
export function PrepareView(props) {
  return <PrepareShell {...props} />;
}
