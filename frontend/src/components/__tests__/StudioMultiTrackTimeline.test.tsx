// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { StrictMode } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { StudioMultiTrackTimeline } from '../studio/StudioMultiTrackTimeline';
import type { StudioComposition } from '../../services/studioApi';

describe('StudioMultiTrackTimeline', () => {
  afterEach(() => {
    cleanup();
  });
  const mockComp: StudioComposition = {
    background: '#000000',
    fps: { numerator: 30, denominator: 1 },
    durationFrames: 90,
    width: 1920,
    height: 1080,
    layers: [
      {
        id: 'layer-text-1',
        name: 'Headline',
        kind: 'text',
        text: 'Special Announcement',
        fontSize: 48,
        color: '#ffffff',
        x: 100,
        y: 100,
      } as any,
    ],
    audioTracks: [
      {
        assetId: 'audio-bg-1',
        role: 'music',
        volume: 0.8,
        startFrame: 0,
      },
    ],
  };

  it('renders timeline with video and audio tracks derived from composition', () => {
    const onSeek = vi.fn();
    const onTogglePlay = vi.fn();

    render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={0}
        fps={30}
        isPlaying={false}
        onSeek={onSeek}
        onTogglePlay={onTogglePlay}
      />
    );

    // Track headers
    expect(screen.getByText('Video 1')).toBeInTheDocument();
    expect(screen.getByText('Audio 1')).toBeInTheDocument();

    // Derived clip names
    expect(screen.getByText('Special Announcement')).toBeInTheDocument();
    expect(screen.getByText('Music 1')).toBeInTheDocument();
  });

  it('handles play/pause toggle click', () => {
    const onSeek = vi.fn();
    const onTogglePlay = vi.fn();

    render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={15}
        fps={30}
        isPlaying={false}
        onSeek={onSeek}
        onTogglePlay={onTogglePlay}
      />
    );

    const playBtn = screen.getByRole('button', { name: 'Play' });
    fireEvent.click(playBtn);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it('selects clip on click and triggers onSelectLayer', () => {
    const onSeek = vi.fn();
    const onTogglePlay = vi.fn();
    const onSelectLayer = vi.fn();

    render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={0}
        fps={30}
        isPlaying={false}
        onSeek={onSeek}
        onTogglePlay={onTogglePlay}
        onSelectLayer={onSelectLayer}
      />
    );

    const clipElement = screen.getByText('Special Announcement');
    fireEvent.click(clipElement);

    expect(onSelectLayer).toHaveBeenCalledWith('layer-text-1');
  });

  it('supports splitting a clip at current frame', () => {
    const onCompositionChange = vi.fn();

    render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={30}
        fps={30}
        isPlaying={false}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onCompositionChange={onCompositionChange}
      />
    );

    // Select clip first
    fireEvent.click(screen.getByText('Special Announcement'));

    // Click split
    const splitBtn = screen.getByRole('button', { name: /Split clip at playhead/i });
    fireEvent.click(splitBtn);

    // onCompositionChange should be called with synced composition
    expect(onCompositionChange).toHaveBeenCalled();
  });

  it('supports drag moving a clip along the track', () => {
    const onCompositionChange = vi.fn();

    render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={0}
        fps={30}
        isPlaying={false}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onCompositionChange={onCompositionChange}
      />
    );

    const clipElement = screen.getByRole('button', { name: 'Clip Special Announcement' });
    
    // Start drag
    fireEvent.mouseDown(clipElement, { clientX: 100, button: 0 });
    // Move 40 pixels right (at zoom 1, pixelsPerFrame is 2, so delta is ~20 frames)
    fireEvent.mouseMove(window, { clientX: 140 });
    // Mouse up
    fireEvent.mouseUp(window);

    expect(onCompositionChange).toHaveBeenCalled();
  });

  it('supports interactive edge trimming of a clip', () => {
    const onCompositionChange = vi.fn();

    render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={0}
        fps={30}
        isPlaying={false}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onCompositionChange={onCompositionChange}
      />
    );

    const trimInHandle = screen.getAllByRole('button', { name: 'Trim in handle' })[0];
    fireEvent.mouseDown(trimInHandle, { clientX: 50, button: 0 });
    fireEvent.mouseMove(window, { clientX: 70 });
    fireEvent.mouseUp(window);

    expect(onCompositionChange).toHaveBeenCalled();
  });

  it('commits a mute toggle exactly once under StrictMode', () => {
    const onCompositionChange = vi.fn();

    render(
      <StrictMode>
        <StudioMultiTrackTimeline
          workspacePath="C:/workspace"
          projectId="proj-1"
          composition={mockComp}
          currentFrame={0}
          fps={30}
          isPlaying={false}
          onSeek={vi.fn()}
          onTogglePlay={vi.fn()}
          onCompositionChange={onCompositionChange}
        />
      </StrictMode>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Toggle mute Audio 1' }));
    expect(onCompositionChange).toHaveBeenCalledTimes(1);
    expect(onCompositionChange.mock.calls[0][0].audioTracks[0].volume).toBe(0);
  });

  it('drops an audio asset with its real asset id and layer id', () => {
    const onCompositionChange = vi.fn();
    const assetId = 'audio-' + 'e'.repeat(64);

    const { container } = render(
      <StudioMultiTrackTimeline
        workspacePath="C:/workspace"
        projectId="proj-1"
        composition={mockComp}
        currentFrame={0}
        fps={30}
        isPlaying={false}
        onSeek={vi.fn()}
        onTogglePlay={vi.fn()}
        onCompositionChange={onCompositionChange}
      />
    );

    const lane = container.querySelector('[data-track-id="track-a1"]') as HTMLElement;
    const dataTransfer = {
      getData: () => JSON.stringify({
        assetId,
        layerId: 'audio-layer-1',
        name: 'Voiceover',
        kind: 'audio',
        durationFrames: 30,
      }),
    };
    fireEvent.drop(lane, { dataTransfer, clientX: 10 });

    expect(onCompositionChange).toHaveBeenCalledTimes(1);
    const composition = onCompositionChange.mock.calls[0][0];
    expect(composition.audioTracks.some((track: { assetId: string }) => track.assetId === assetId)).toBe(true);
    const audioClip = composition.tracks
      .find((track: { id: string }) => track.id === 'track-a1')
      .clips.find((clip: { assetId: string }) => clip.assetId === assetId);
    expect(audioClip.layerId).toBe('audio-layer-1');
  });
});
