import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StudioRenderSizeSelect } from '../StudioRenderSizeSelect';

afterEach(cleanup);

const landscape = { width: 1920, height: 1080 };
const ultrawide = { width: 2560, height: 1080 };

describe('Studio render size picker', () => {
  it('shows the selected tier and the real output size for the project aspect', () => {
    render(<StudioRenderSizeSelect value="1080p" aspect={landscape} onChange={vi.fn()} />);

    expect(screen.getByRole('combobox', { name: 'Render resolution' })).toHaveTextContent('1080p Full HD');
    expect(screen.getByRole('status', { name: 'Resolved MP4 output size' })).toHaveTextContent('1920×1080');
  });

  it('lists every tier with its resolved dimensions', () => {
    render(<StudioRenderSizeSelect value="720p" aspect={landscape} onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Render resolution' }));

    expect(screen.getAllByRole('option')).toHaveLength(7);
    expect(screen.getByRole('option', { name: /360p Draft/ })).toHaveTextContent('640 × 360');
    expect(screen.getByRole('option', { name: /1080p Full HD/ })).toHaveTextContent('1920 × 1080');
    expect(screen.getByRole('option', { name: /2160p 4K UHD/ })).toHaveTextContent('3840 × 2160');
  });

  it('reports the selected tier when another size is picked', () => {
    const onChange = vi.fn();
    render(<StudioRenderSizeSelect value="360p" aspect={landscape} onChange={onChange} />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Render resolution' }));
    fireEvent.click(screen.getByRole('option', { name: /1440p QHD 2K/ }));

    expect(onChange).toHaveBeenCalledWith('1440p');
    expect(screen.getByRole('combobox', { name: 'Render resolution' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('warns instead of offering a size the encoder cannot render', () => {
    const onChange = vi.fn();
    render(<StudioRenderSizeSelect value="1080p" aspect={ultrawide} onChange={onChange} />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Render resolution' }));

    const fourK = screen.getByRole('option', { name: /2160p 4K UHD/ });
    expect(fourK).toBeDisabled();
    expect(fourK).toHaveTextContent('exceeds the 3840 px encoder limit');
    fireEvent.click(fourK);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('surfaces an amber readout when the selected size no longer fits the aspect', () => {
    render(<StudioRenderSizeSelect value="2160p" aspect={ultrawide} onChange={vi.fn()} />);

    const badge = screen.getByRole('status', { name: 'Resolved MP4 output size' });
    expect(badge).toHaveTextContent('5120×2160');
    expect(badge.getAttribute('title')).toContain('3840 px encoder limit');
  });

  it('disables the picker while a render is in flight', () => {
    render(<StudioRenderSizeSelect value="1080p" aspect={landscape} disabled onChange={vi.fn()} />);

    expect(screen.getByRole('combobox', { name: 'Render resolution' })).toBeDisabled();
  });
});
