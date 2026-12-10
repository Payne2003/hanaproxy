import React from 'react';
import { CountryProxyClient } from './CountryProxyClient';

const PREBUILT_COUNTRIES = [
  'us',
  'ca',
  'jp',
  'sg',
  'mx',
  'de',
  'gb',
  'fr',
  'nl',
  'au',
  'kr',
  'vn',
  'in',
  'br',
  'th',
  'id',
  'pl',
  'tr',
  'it',
  'es',
  '_'
];

export function generateStaticParams() {
  return PREBUILT_COUNTRIES.map((country) => ({ country }));
}

export default async function CountryProxyPage({
  params
}: {
  params: Promise<{ country: string }>;
}) {
  const { country } = await params;
  return <CountryProxyClient initialCountry={country} />;
}
