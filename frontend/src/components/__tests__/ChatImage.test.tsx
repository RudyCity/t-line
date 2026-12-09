import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChatImage, classifyImageUrl } from '../superAgent/ChatImage';

afterEach(cleanup);

describe('classifyImageUrl', () => {
  it('treats http(s) and data URLs as remote images', () => {
    expect(classifyImageUrl('https://cdn.example.com/a.png')).toEqual({ kind: 'remote', url: 'https://cdn.example.com/a.png' });
    expect(classifyImageUrl('data:image/png;base64,AAA')).toEqual({ kind: 'remote', url: 'data:image/png;base64,AAA' });
  });

  it('normalises file URLs and Windows paths', () => {
    expect(classifyImageUrl('file:///D:/shots/a.png')).toEqual({ kind: 'file', path: 'D:/shots/a.png' });
    expect(classifyImageUrl('/D:/shots/a.png')).toEqual({ kind: 'file', path: 'D:/shots/a.png' });
    expect(classifyImageUrl('C:\\shots\\a.png')).toEqual({ kind: 'file', path: 'C:\\shots\\a.png' });
  });
});

describe('ChatImage', () => {
  it('opens a closable preview for remote images', () => {
    render(<ChatImage alt="trend" url="https://cdn.example.com/trend.png" />);

    fireEvent.click(screen.getByRole('button', { name: 'Open image preview: trend' }));
    expect(screen.getByRole('dialog', { name: 'Image preview: trend' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the file tab for local image paths', () => {
    const onOpenFile = vi.fn();
    render(<ChatImage alt="chart" url="file:///D:/shots/chart.png" onOpenFile={onOpenFile} />);

    fireEvent.click(screen.getByText('chart'));
    expect(onOpenFile).toHaveBeenCalledWith('D:/shots/chart.png', 'chart');
  });

  it('renders a quiet chip when no file handler exists', () => {
    render(<ChatImage alt="chart" url="D:/shots/chart.png" />);
    expect(screen.getByText('chart')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
