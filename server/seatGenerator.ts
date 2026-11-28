import type {
  AircraftConfiguration,
  CabinClass,
  CabinSectionLayout,
  Seat,
  SeatPosition,
  SeatStatus,
  SeatType,
} from '../src/types/aerofly.ts';

export function buildSeatsForConfiguration(
  flightId: string,
  config: AircraftConfiguration,
  occupiedRate = 0.22,
  seedOffset = 0
): Omit<Seat, 'locked_by_user_id' | 'locked_by_session' | 'lock_expires_at'>[] {
  const result: Omit<Seat, 'locked_by_user_id' | 'locked_by_session' | 'lock_expires_at'>[] = [];
  const exitSet = new Set(config.exit_rows);

  const allRows = config.sections.flatMap((s) => {
    const rows: { rowNum: number; section: CabinSectionLayout }[] = [];
    for (let r = s.startRow; r <= s.endRow; r++) {
      rows.push({ rowNum: r, section: s });
    }
    return rows;
  });

  let currentZ = -((config.cabin_length || allRows.length * 1.25) / 2) + 2.2;

  allRows.forEach(({ rowNum, section }, rowIdx) => {
    const prevSection = rowIdx > 0 ? allRows[rowIdx - 1].section.cabinClass : null;
    if (prevSection && prevSection !== section.cabinClass) {
      // Galley / Lavatory / Bulkhead spacing between cabin classes
      currentZ += 1.45;
    }

    const rowPitch =
      section.cabinClass === 'VIP Suite'
        ? 2.45
        : section.cabinClass === 'First'
        ? 1.95
        : section.cabinClass === 'Business'
        ? 1.52
        : section.cabinClass === 'Premium Economy'
        ? 1.24
        : exitSet.has(rowNum)
        ? 1.28
        : 1.02;

    const cols = section.columns;
    const aisleSet = new Set(section.aisleAfterIndices);
    const aisleWidth =
      section.cabinClass === 'VIP Suite'
        ? 1.05
        : section.cabinClass === 'First'
        ? 0.85
        : section.cabinClass === 'Business'
        ? 0.72
        : section.cabinClass === 'Premium Economy'
        ? 0.66
        : 0.62;
    const seatWidthUnit =
      section.cabinClass === 'VIP Suite'
        ? 1.38
        : section.cabinClass === 'First'
        ? 1.08
        : section.cabinClass === 'Business'
        ? 0.88
        : section.cabinClass === 'Premium Economy'
        ? 0.68
        : 0.56;

    const totalWidth = cols.length * seatWidthUnit + aisleSet.size * aisleWidth;
    let cursorX = -totalWidth / 2 + seatWidthUnit / 2;

    const isFrontRow = rowNum === section.startRow;
    const isExitRow = exitSet.has(rowNum);

    cols.forEach((colLetter, colIdx) => {
      let seatPosition: SeatPosition = 'Middle';
      if (colIdx === 0 || colIdx === cols.length - 1) {
        seatPosition = 'Window';
      } else if (aisleSet.has(colIdx) || aisleSet.has(colIdx - 1)) {
        seatPosition = 'Aisle';
      }

      let seatType: SeatType = 'Standard';
      let extraCharge = 0;
      let legroomInches = 31;
      let widthInches = 17.5;

      if (section.cabinClass === 'VIP Suite') {
        seatType = 'VIP Private Suite';
        extraCharge = seatPosition === 'Window' ? 350 : 200;
        legroomInches = 86;
        widthInches = 30.0;
      } else if (section.cabinClass === 'First') {
        seatType = 'First Suite';
        extraCharge = seatPosition === 'Window' ? 140 : 60;
        legroomInches = 78;
        widthInches = 24.5;
      } else if (section.cabinClass === 'Business') {
        seatType = 'Business Pod';
        extraCharge = seatPosition === 'Window' ? 75 : 0;
        legroomInches = 62;
        widthInches = 21.0;
      } else if (section.cabinClass === 'Premium Economy') {
        seatType = 'Premium Economy Recliner';
        extraCharge = isFrontRow ? 65 : seatPosition === 'Window' ? 40 : 25;
        legroomInches = 38;
        widthInches = 19.5;
      } else {
        if (isExitRow) {
          seatType = 'Emergency Exit';
          extraCharge = 75;
          legroomInches = 39;
          widthInches = 18.0;
        } else if (isFrontRow) {
          seatType = 'Front Row';
          extraCharge = 60;
          legroomInches = 36;
          widthInches = 18.0;
        } else if (rowNum <= section.startRow + 2) {
          seatType = 'Extra Legroom';
          extraCharge = 45;
          legroomInches = 35;
          widthInches = 17.8;
        } else if (seatPosition === 'Window') {
          seatType = 'Window Premium';
          extraCharge = 22;
          legroomInches = 31;
          widthInches = 17.5;
        } else {
          seatType = 'Standard';
          extraCharge = 0;
          legroomInches = 31;
          widthInches = 17.5;
        }
      }

      // Deterministic status distribution: available, occupied, and restricted (crew/blocked)
      const tailChar = flightId.charCodeAt(flightId.length - 1) || 65;
      const hash = ((rowNum * 37 + colIdx * 19 + seedOffset * 13 + tailChar * 7) % 100) / 100;

      let status: SeatStatus = 'available';
      const isLastEconomyRowCrewBlock =
        section.cabinClass === 'Economy' && rowNum === section.endRow && colIdx === cols.length - 1;
      if (isLastEconomyRowCrewBlock || (hash >= 0.96 && section.cabinClass === 'Economy')) {
        status = 'restricted';
        seatType = 'Crew / Restricted';
        extraCharge = 0;
      } else if (hash < occupiedRate) {
        status = 'occupied';
      }

      const isUpperDeck =
        Boolean(config.is_double_deck) &&
        (section.cabinClass === 'VIP Suite' ||
          section.cabinClass === 'First' ||
          section.cabinClass === 'Business');

      const seatNumber = `${rowNum}${colLetter}`;
      result.push({
        id: `${flightId}-${seatNumber}`,
        flight_id: flightId,
        seat_number: seatNumber,
        row_num: rowNum,
        col_letter: colLetter,
        cabin_class: section.cabinClass as CabinClass,
        seat_position: seatPosition,
        seat_type: seatType,
        legroom_inches: legroomInches,
        width_inches: widthInches,
        extra_charge: extraCharge,
        status,
        deck: isUpperDeck ? 'upper' : 'main',
        x_pos: Number(cursorX.toFixed(3)),
        z_pos: Number(currentZ.toFixed(3)),
      });

      cursorX += seatWidthUnit;
      if (aisleSet.has(colIdx)) {
        cursorX += aisleWidth;
      }
    });

    currentZ += rowPitch;
  });

  return result;
}
