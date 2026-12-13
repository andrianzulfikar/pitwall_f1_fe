import './style.css';
import { CameraPreset, kAppVersionLabel, QualityPreset } from './core/config';
import { installGlobalErrorHandlers, logger } from './core/logger';
import { SceneManager } from './engine/SceneManager';

installGlobalErrorHandlers();

const canvas = document.getElementById('race-canvas') as HTMLCanvasElement;
const fpsBadge = document.getElementById('fpsBadge')!;
const drawCallBadge = document.getElementById('drawCallBadge')!;
const zoomLabel = document.getElementById('zoomLabel')!;
const versionBadge = document.getElementById('versionBadge')!;
const qualitySelect = document.getElementById('qualitySelect') as HTMLSelectElement;

versionBadge.textContent = kAppVersionLabel;

const sceneManager = new SceneManager(canvas, 'balanced', ({ fps, drawCalls }) => {
  fpsBadge.textContent = `${fps} FPS`;
  drawCallBadge.textContent = `${drawCalls} DC`;
});

document.querySelectorAll<HTMLButtonElement>('.cam-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = btn.dataset.cam as CameraPreset;
    document.querySelectorAll('.cam-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    sceneManager.setCameraPreset(preset);
  });
});

document.getElementById('zoomInBtn')!.addEventListener('click', () => {
  const pct = sceneManager.adjustZoom(-0.12);
  zoomLabel.textContent = `${pct}%`;
});

document.getElementById('zoomOutBtn')!.addEventListener('click', () => {
  const pct = sceneManager.adjustZoom(0.12);
  zoomLabel.textContent = `${pct}%`;
});

qualitySelect.addEventListener('change', () => {
  sceneManager.setQuality(qualitySelect.value as QualityPreset);
});

logger.info('Pitwall F1 Fase 1 ready');
