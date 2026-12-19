import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ArchiveFilePreview } from '../previews/ArchiveFilePreview';
import { OfficeFilePreview } from '../previews/OfficeFilePreview';

const jsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  }) as unknown as Response;

describe('archive file preview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists entries and previews a text entry without extracting to disk', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('/api/fs/archive/list')) {
        return jsonResponse({
          format: 'zip',
          truncated: false,
          entries: [
            { name: 'hello.txt', size: 14, packed: 14, isDir: false },
            { name: 'docs', size: 0, packed: 0, isDir: true }
          ]
        });
      }
      return {
        ok: true,
        status: 200,
        text: async () => 'hello from zip'
      } as unknown as Response;
    });

    render(<ArchiveFilePreview filePath="D:/demo/bundle.zip" token="t" onReveal={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('hello.txt')).toBeInTheDocument());
    expect(screen.getByText('ZIP · 2 entries')).toBeInTheDocument();

    fireEvent.click(screen.getByText('hello.txt'));
    await waitFor(() => expect(screen.getByText('hello from zip')).toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/fs/archive/read?path='),
      expect.objectContaining({ headers: { Authorization: 'Bearer t' } })
    );
  });

  it('explains how to enable RAR when the client has no WinRAR or 7-Zip', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      jsonResponse({ error: 'Reading RAR needs WinRAR or 7-Zip installed on this client.', code: 'archive_tool_unavailable' }, 503)
    );

    render(<ArchiveFilePreview filePath="D:/demo/bundle.rar" token="t" onReveal={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Archive Unavailable')).toBeInTheDocument());
    expect(screen.getByText(/Install WinRAR or 7-Zip/)).toBeInTheDocument();
  });
});

describe('office file preview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:office'), revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the conversion hint when the suite cannot produce a PDF', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      jsonResponse({ error: 'The document could not be converted.', code: 'conversion_failed' }, 422)
    );

    render(<OfficeFilePreview filePath="D:/demo/report.docx" token="t" onReveal={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Preview Unavailable')).toBeInTheDocument());
    expect(screen.getByText(/password protected, damaged, or blocked/)).toBeInTheDocument();
    expect(screen.getByText('The document could not be converted.')).toBeInTheDocument();
  });

  it('renders the converted PDF in an in-app frame', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => ({ size: 4 })
    } as unknown as Response);

    render(<OfficeFilePreview filePath="D:/demo/report.docx" token="t" onReveal={vi.fn()} />);

    await waitFor(() => expect(screen.getByTitle('Office document preview')).toBeInTheDocument());
    expect(screen.getByTitle('Office document preview').getAttribute('src')).toBe('blob:office');
  });
});
