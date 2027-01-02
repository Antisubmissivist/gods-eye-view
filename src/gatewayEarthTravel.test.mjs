import test from 'node:test';
import assert from 'node:assert/strict';
import {
  flightArc,
  flightBookingLinks,
  parseDuffelOffers,
  parseRakutenHotel,
  rakutenSearchLink,
  resolveAirport,
} from '../gateway/src/earth/travel.js';

test('resolveAirport matches IATA codes, English/Chinese/Japanese city names, and coordinates', () => {
  assert.equal(resolveAirport('HND')?.code, 'HND');
  assert.equal(resolveAirport('京都')?.code, 'ITM');
  assert.equal(resolveAirport('札幌')?.code, 'CTS');
  assert.equal(resolveAirport('Hamamatsu')?.code, 'NGO');
  assert.equal(
    resolveAirport('UnknownTown', { lat: 33.6, lon: 130.4 })?.code,
    'FUK',
  );
});

test('flightArc returns an elevated 3D great-circle arc peaking in the middle', () => {
  const from = resolveAirport('HND');
  const to = resolveAirport('CTS');
  const arc = flightArc(from, to, 20);
  assert.equal(arc.length, 21);
  assert.equal(arc[0][2], 0);
  assert.equal(arc[20][2], 0);
  assert.ok(arc[10][2] > 50_000);
});

test('parseRakutenHotel extracts live JPY price, rating, and direct booking URL', () => {
  const hotel = parseRakutenHotel(
    {
      hotel: [
        {
          hotelBasicInfo: {
            hotelNo: 12345,
            hotelName: '三井ガーデンホテル京都駅前',
            latitude: 34.987,
            longitude: 135.761,
            reviewAverage: 4.5,
            reviewCount: 820,
            hotelMinCharge: 12800,
            address1: '京都府京都市',
            address2: '下京区',
            planListUrl: 'https://travel.rakuten.co.jp/HOTEL/12345/12345.html',
          },
        },
        {
          roomInfo: [
            {
              roomBasicInfo: {
                planName: '早割素泊まりプラン',
                reserveUrl: 'https://travel.rakuten.co.jp/HOTEL/12345/book',
              },
            },
            { dailyCharge: { total: 11900 } },
          ],
        },
      ],
    },
    { lat: 34.9858, lon: 135.7588 },
  );
  assert.equal(hotel.priceYen, 11900);
  assert.equal(hotel.price, '¥11,900');
  assert.equal(hotel.rating, 4.5);
  assert.equal(hotel.bookingUrl, 'https://travel.rakuten.co.jp/HOTEL/12345/book');
});

test('parseDuffelOffers sorts cheapest offers first and formats carrier/times', () => {
  const offers = parseDuffelOffers([
    {
      id: 'off_2',
      total_amount: '28900',
      total_currency: 'JPY',
      slices: [
        {
          duration: 'PT1H35M',
          segments: [
            {
              origin: { iata_code: 'HND' },
              destination: { iata_code: 'CTS' },
              departing_at: '2027-01-08T09:00:00',
              arriving_at: '2027-01-08T10:35:00',
              marketing_carrier: { iata_code: 'NH', name: 'ANA' },
              flight_number: '55',
            },
          ],
        },
      ],
    },
    {
      id: 'off_1',
      total_amount: '19800',
      total_currency: 'JPY',
      slices: [
        {
          duration: 'PT1H40M',
          segments: [
            {
              origin: { iata_code: 'HND' },
              destination: { iata_code: 'CTS' },
              departing_at: '2027-01-08T07:15:00',
              arriving_at: '2027-01-08T08:55:00',
              marketing_carrier: { iata_code: 'JL', name: 'JAL' },
              flight_number: '503',
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(offers.length, 2);
  assert.equal(offers[0].offerId, 'off_1');
  assert.equal(offers[0].flight, 'JL503');
  assert.equal(offers[0].departs, '07:15');
  assert.equal(offers[0].stops, 0);
});

test('rakutenSearchLink and flightBookingLinks carry pre-filled dates and adults', () => {
  const rUrl = rakutenSearchLink('京都駅', {
    checkIn: '2027-01-08',
    checkOut: '2027-01-09',
    adults: 2,
  });
  assert.ok(rUrl.includes('f_nen1=2027'));
  assert.ok(rUrl.includes('f_hi1=08'));
  assert.ok(rUrl.includes('f_otona_su=2'));

  const fLinks = flightBookingLinks({
    fromCode: 'HND',
    toCode: 'CTS',
    date: '2027-01-08',
    adults: 1,
  });
  assert.equal(fLinks.length, 2);
  assert.ok(fLinks[0].url.includes('HND'));
  assert.ok(fLinks[1].url.includes('/hnd/cts/270108/'));
});
