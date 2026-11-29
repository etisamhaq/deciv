"""Everything that ties the pipeline to one country, in one place.

The engine (hex grid, projection, builders, browser) is country-agnostic; this module says which country
it draws. Germany: 16 Länder ("states") and 400 Kreise ("counties"), NUTS 2021.
"""

COUNTRY_CODE = "DE"  # ISO 3166-1 alpha-2 / NUTS country code
COUNTRY_NAME = "Germany"
COUNTRY_ADM0_A3 = "DEU"  # Natural Earth code (to tell the country apart from its neighbours)

# Albers equal-area conic fitted to Germany (standard parallels at 1/6 and 5/6 of 47.3°N–55.1°N).
ALBERS = {"lat1": 48.6, "lat2": 53.8, "lat0": 51.0, "lon0": 10.5}

# Lon/lat window around the country plus the map margin (neighbours and seas shown fogged).
BBOX = (3.5, 45.8, 17.5, 56.6)  # (lon_min, lat_min, lon_max, lat_max)

# Germany is ~1/23 of the lower 48's area, so the hexes are smaller than usaciv's 25 km to keep a similar
# number of land hexes (~3,800) and the same look: a 6 km hex covers ~94 km², a Kreis ~10 hexes on average.
HEX_RADIUS_KM = 6.0
MARGIN_KM = 70.0

# Names for the two administrative levels, as the UI and Almanac print them.
STATE_TERM = ("Land", "Länder")
COUNTY_TERM = ("Kreis", "Kreise")
