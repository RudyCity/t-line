import React from 'react';
import { FormField, Button, Select } from '../Form';
import { THEMES, UI_FONTS, MONO_FONTS, type CalmDensity } from '../../hooks/useThemeAndFonts';
import { InterfaceMotionSetting } from './InterfaceMotionSetting';
import { DisplayPreferences } from './DisplayPreferences';

const UI_FONT_OPTIONS = Object.keys(UI_FONTS).map(f => ({ value: f, label: f }));
const MONO_FONT_OPTIONS = Object.keys(MONO_FONTS).map(f => ({ value: f, label: f }));

const FONT_WEIGHT_OPTIONS = [
  { value: '300', label: 'Light (300)' },
  { value: '400', label: 'Regular (400)' },
  { value: '500', label: 'Medium (500)' },
  { value: '600', label: 'Semibold (600)' },
  { value: '700', label: 'Bold (700)' }
];

const ACCENT_PRESETS = [
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Teal', value: '#0d9488' },
  { name: 'Emerald', value: '#10b981' },
  { name: 'Amber', value: '#f59e0b' },
  { name: 'Rose', value: '#f43f5e' },
  { name: 'Steel', value: '#64748b' },
  { name: 'Indigo', value: '#6366f1' },
  { name: 'Violet', value: '#8b5cf6' },
];

export interface AppearanceSettingsPanelProps {
  theme: string;
  setTheme: (theme: string) => void;
  accentColor: string;
  setAccentColor: (color: string) => void;
  fontSans: string;
  setFontSans: (font: string) => void;
  fontMono: string;
  setFontMono: (font: string) => void;
  fontSansWeight: string;
  setFontSansWeight: (weight: string) => void;
  fontMonoWeight: string;
  setFontMonoWeight: (weight: string) => void;
  terminalFontSize: number;
  setTerminalFontSize: (size: number) => void;
  calmDensity: CalmDensity;
  onCalmDensityChange: (density: CalmDensity) => void;
  onClose: () => void;
}

export const AppearanceSettingsPanel: React.FC<AppearanceSettingsPanelProps> = ({
  theme,
  setTheme,
  accentColor,
  setAccentColor,
  fontSans,
  setFontSans,
  fontMono,
  setFontMono,
  fontSansWeight,
  setFontSansWeight,
  fontMonoWeight,
  setFontMonoWeight,
  terminalFontSize,
  setTerminalFontSize,
  calmDensity,
  onCalmDensityChange,
  onClose,
}) => {
  return (
    <div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

        {/* Theme Selector */}
        <div>
          <h4 style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '8px' }}>
            Theme Preset
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
            {Object.entries(THEMES).map(([key, preset]) => {
              const isSelected = theme === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setTheme(key)}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '8px',
                    background: isSelected ? 'var(--surface-overlay-active, rgba(255,255,255,0.06))' : 'var(--surface-overlay, rgba(255,255,255,0.02))',
                    border: isSelected ? '1.5px solid var(--color-primary)' : '1.5px solid var(--border-color)',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    transition: 'all 0.2s ease',
                    boxShadow: isSelected ? 'var(--card-active-shadow, 0 0 8px var(--color-primary-glow))' : 'none'
                  }}
                >
                  <span style={{ fontSize: '0.75rem', fontWeight: isSelected ? 600 : 400, color: isSelected ? 'var(--text-main)' : 'var(--text-muted)' }}>
                    {preset.name}
                  </span>
                  <div style={{ display: 'flex', gap: '3px' }}>
                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: preset.bgMain, border: '1px solid rgba(255,255,255,0.1)' }} />
                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: preset.bgSidebar, border: '1px solid rgba(255,255,255,0.1)' }} />
                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: preset.defaultAccent, border: '1px solid rgba(255,255,255,0.1)' }} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Reading density and the conversation strip are independent of palette choice. */}
        <DisplayPreferences
          theme={theme}
          calmDensity={calmDensity}
          onCalmDensityChange={onCalmDensityChange}
        />

        {/* Ambient motion is a performance preference, not a palette one. */}
        <InterfaceMotionSetting />

        {/* Accent Color Selector */}
        <div>
          <h4 style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '8px' }}>
            Primary Accent Color
          </h4>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            {ACCENT_PRESETS.map(preset => {
              const isSelected = accentColor.toLowerCase() === preset.value.toLowerCase();
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setAccentColor(preset.value)}
                  style={{
                    width: '22px',
                    height: '22px',
                    borderRadius: '50%',
                    background: preset.value,
                    border: isSelected ? '2px solid var(--text-main, #ffffff)' : '1px solid var(--border-color, rgba(255,255,255,0.2))',
                    cursor: 'pointer',
                    padding: 0,
                    boxShadow: isSelected ? '0 0 0 2px var(--bg-card), 0 0 0 4px ' + preset.value : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'transform 0.1s ease',
                    transform: isSelected ? 'scale(1.1)' : 'none',
                  }}
                  title={preset.name}
                >
                  {isSelected && (
                    <span style={{ color: '#ffffff', fontSize: '9px', fontWeight: 'bold' }}>✓</span>
                  )}
                </button>
              );
            })}

            {/* Custom Color Input */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: '4px' }}>
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                style={{
                  width: '22px',
                  height: '22px',
                  padding: 0,
                  border: 'none',
                  borderRadius: '50%',
                  background: 'none',
                  cursor: 'pointer'
                }}
                title="Custom Color"
              />
              <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                {accentColor.toUpperCase()}
              </span>
            </div>
          </div>
        </div>

        {/* Fonts Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
          <FormField label="UI Font Family" className="mb-0">
            <Select
              value={fontSans}
              onChange={(val) => setFontSans(val)}
              options={UI_FONT_OPTIONS}
              searchable={true}
            />
          </FormField>
          <FormField label="Terminal Font Family" className="mb-0">
            <Select
              value={fontMono}
              onChange={(val) => setFontMono(val)}
              options={MONO_FONT_OPTIONS}
              searchable={true}
            />
          </FormField>
        </div>

        {/* Font Weights Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px', marginTop: '12px' }}>
          <FormField label="UI Font Weight" className="mb-0">
            <Select
              value={fontSansWeight}
              onChange={(val) => setFontSansWeight(val)}
              options={FONT_WEIGHT_OPTIONS}
            />
          </FormField>
          <FormField label="Terminal Font Weight" className="mb-0">
            <Select
              value={fontMonoWeight}
              onChange={(val) => setFontMonoWeight(val)}
              options={FONT_WEIGHT_OPTIONS}
            />
          </FormField>
        </div>

        {/* Terminal Font Size Slider */}
        <FormField label={`Terminal Font Size (${terminalFontSize}px)`} className="mb-0">
          <input
            type="range"
            min="5"
            max="24"
            value={terminalFontSize}
            onChange={(e) => setTerminalFontSize(Number(e.target.value))}
            style={{
              width: '100%',
              accentColor: 'var(--color-primary)',
              cursor: 'pointer'
            }}
          />
        </FormField>

      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '24px' }}>
        <Button type="button" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
};

export default AppearanceSettingsPanel;
