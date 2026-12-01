import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithShell, vehicle } from '../../test/render';
import { BatteryHealth } from './BatteryHealth';

const ready = { status: 'READY', stateOfHealthPct: 94, fullChargeRangeMi: 296, rangeConfidence: 'HIGH', degradationPctPerYear: 1.8, computedAt: '2026-11-23T06:00:00Z', modelVersion: 'bi-1.3.0', stale: false };

describe('BatteryHealth', () => {
  it('shows health, full-charge range and confidence', () => {
    renderWithShell(<BatteryHealth vehicle={vehicle({ batteryInsights: ready })} />);
    expect(screen.getByText('94 %', { selector: '[data-qa="battery-soh"]' })).toBeInTheDocument();
    expect(screen.getByText('296 mi', { selector: '[data-qa="battery-range"]' })).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.queryByText('Out of date')).toBeNull();
  });

  it('marks old values as out of date', () => {
    renderWithShell(<BatteryHealth vehicle={vehicle({ batteryInsights: { ...ready, stale: true } })} />);
    expect(screen.getByText('Out of date')).toBeInTheDocument();
  });

  it('says when the insights are still being calculated', () => {
    renderWithShell(<BatteryHealth vehicle={vehicle({ batteryInsights: { status: 'COMPUTING', retryAfterS: 300 } })} />);
    expect(screen.getByText('Calculating battery health. Try again later.')).toBeInTheDocument();
  });

  it('shows a rejected answer as a failure, with no value', () => {
    const error = 'Battery insights rejected (invalid data: fullChargeRangeMi=-12 (allowed 0 to 1000))';
    renderWithShell(<BatteryHealth vehicle={vehicle({ batteryInsights: { error, invalid: ['fullChargeRangeMi=-12 (allowed 0 to 1000)'] } })} />);
    expect(screen.getByRole('alert')).toHaveTextContent(`Unavailable: ${error}`);
    expect(screen.queryByText(/-12 mi/)).toBeNull();
  });

  it('says that an ICE car has no traction battery', () => {
    renderWithShell(<BatteryHealth vehicle={vehicle({ powertrain: 'ICE', batteryInsights: null })} />);
    expect(screen.getByText('This vehicle has no traction battery (ICE).')).toBeInTheDocument();
  });
});
