# Kevin's List — 100 Median-Population Counties (2 per State)

Locality list 2 of 2 for the Kevin's List price index. These 100 counties are a second sample, separate from the top-100 metros: typical, middle-of-the-road counties rather than the biggest cities. Each county on this list gets two price checks (two shops), per the library plan.

## Data vintage and sources

- **Vintage: 2025** — U.S. Census Bureau, Population Estimates Program (PEP), Vintage 2025. Populations are the **July 1, 2025** resident population estimates.
- **Primary source file** (Census Bureau, downloaded 2026-12-05): `https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/counties/totals/co-est2025-alldata.csv`
- **Coverage:** all 3,143 county equivalents in the 50 states (Louisiana parishes and Alaska boroughs/census areas counted as counties). **DC is excluded** (not a state, and a single county-equivalent). Puerto Rico municipios are excluded (not a state).

## Method

- For each state, the **median county population** is the middle county population when all of the state's counties are ranked by size. For states with an **even** number of counties, the median is the average of the two middle values (shown with .5 where applicable).
- The two counties picked are the ones with the **smallest absolute difference** from that median. Ties are broken by smaller population, then alphabetically. `Diff` is the county's population minus the state median (negative = below the median).
- A median county may sit inside a top-100 metro — that is fine; the two lists are separate samples and overlap is expected.
- **Connecticut quirk:** Connecticut has no functioning counties; the Census Bureau's county equivalents there are the nine planning regions (e.g. Greater Bridgeport Planning Region), so those appear as the \"counties\" for CT.
- Spot-checks (independently recomputed): California (58 counties, median 186,985.5 — Shasta and El Dorado are exactly symmetric, ±5,337.5), Delaware (3 counties — the median *is* Sussex County, diff 0), Texas (254 counties — Andrews and Bosque are ±2 people from the median), Ohio (88 counties — Huron and Washington are ±69.5).

## The list

| State | Counties in state | Median county pop. | County 1 | Pop. | Diff | County 2 | Pop. | Diff |
|-------|------------------:|-------------------:|----------|-----:|-----:|----------|-----:|-----:|
| Alabama | 67 | 34,253 | Chambers County | 34,253 | 0 | Lawrence County | 33,843 | -410 |
| Alaska | 30 | 6,165 | Prince of Wales-Hyder Census Area | 5,777 | -388 | Chugach Census Area | 6,553 | 388 |
| Arizona | 15 | 126,332 | Cochise County | 126,332 | 0 | Navajo County | 109,946 | -16,386 |
| Arkansas | 75 | 18,410 | Madison County | 18,410 | 0 | Sharp County | 18,122 | -288 |
| California | 58 | 186,985.5 | Shasta County | 181,648 | -5,337.5 | El Dorado County | 192,323 | 5,337.5 |
| Colorado | 64 | 15,443.5 | Las Animas County | 14,391 | -1,052.5 | Grand County | 16,496 | 1,052.5 |
| Connecticut | 9 | 337,697 | Greater Bridgeport Planning Region | 337,697 | 0 | Southeastern Connecticut Planning Region | 284,015 | -53,682 |
| Delaware | 3 | 277,140 | Sussex County | 277,140 | 0 | Kent County | 194,786 | -82,354 |
| Florida | 67 | 157,772 | Sumter County | 157,772 | 0 | Martin County | 166,272 | 8,500 |
| Georgia | 159 | 24,376 | Tattnall County | 24,376 | 0 | Burke County | 24,408 | 32 |
| Hawaii | 5 | 160,592 | Maui County | 160,592 | 0 | Hawaii County | 210,043 | 49,451 |
| Idaho | 44 | 15,048.5 | Fremont County | 14,208 | -840.5 | Franklin County | 15,889 | 840.5 |
| Illinois | 102 | 24,344 | Saline County | 22,772 | -1,572 | McDonough County | 25,916 | 1,572 |
| Indiana | 92 | 34,643 | Miami County | 34,487 | -156 | Steuben County | 34,799 | 156 |
| Iowa | 99 | 14,901 | Floyd County | 14,901 | 0 | Hamilton County | 14,944 | 43 |
| Kansas | 105 | 7,018 | Wabaunsee County | 7,018 | 0 | Grant County | 7,028 | 10 |
| Kentucky | 120 | 19,789.5 | Harrison County | 19,627 | -162.5 | Letcher County | 19,952 | 162.5 |
| Louisiana | 64 | 31,725.5 | Jefferson Davis Parish | 31,471 | -254.5 | Evangeline Parish | 31,980 | 254.5 |
| Maine | 16 | 54,395.5 | Somerset County | 51,620 | -2,775.5 | Hancock County | 57,171 | 2,775.5 |
| Maryland | 24 | 111,911.5 | Cecil County | 107,131 | -4,780.5 | St. Mary's County | 116,692 | 4,780.5 |
| Massachusetts | 14 | 505,583.5 | Hampden County | 464,338 | -41,245.5 | Plymouth County | 546,829 | 41,245.5 |
| Michigan | 83 | 37,842 | Houghton County | 37,842 | 0 | Delta County | 36,582 | -1,260 |
| Minnesota | 87 | 22,369 | Hubbard County | 22,369 | 0 | Nobles County | 22,338 | -31 |
| Mississippi | 82 | 21,525.5 | Tippah County | 21,389 | -136.5 | Leake County | 21,662 | 136.5 |
| Missouri | 115 | 19,093 | Perry County | 19,093 | 0 | Ste. Genevieve County | 18,689 | -404 |
| Montana | 56 | 7,819 | Valley County | 7,385 | -434 | Rosebud County | 8,253 | 434 |
| Nebraska | 93 | 6,170 | Clay County | 6,170 | 0 | Antelope County | 6,352 | 182 |
| Nevada | 17 | 17,267 | Humboldt County | 17,267 | 0 | Churchill County | 25,851 | 8,584 |
| New Hampshire | 10 | 85,747 | Cheshire County | 78,269 | -7,478 | Grafton County | 93,225 | 7,478 |
| New Jersey | 21 | 481,439 | Burlington County | 481,439 | 0 | Morris County | 524,251 | 42,812 |
| New Mexico | 33 | 26,260 | San Miguel County | 26,260 | 0 | Cibola County | 26,807 | 547 |
| New York | 62 | 85,918 | Sullivan County | 80,586 | -5,332 | Wayne County | 91,250 | 5,332 |
| North Carolina | 100 | 53,178.5 | Duplin County | 51,571 | -1,607.5 | Watauga County | 54,786 | 1,607.5 |
| North Dakota | 53 | 3,838 | Pierce County | 3,838 | 0 | Wells County | 3,729 | -109 |
| Ohio | 88 | 58,319.5 | Huron County | 58,250 | -69.5 | Washington County | 58,389 | 69.5 |
| Oklahoma | 77 | 20,322 | Texas County | 20,322 | 0 | Adair County | 19,828 | -494 |
| Oregon | 36 | 45,781 | Clatsop County | 40,926 | -4,855 | Lincoln County | 50,636 | 4,855 |
| Pennsylvania | 67 | 82,878 | Indiana County | 82,878 | 0 | Lawrence County | 83,911 | 1,033 |
| Rhode Island | 5 | 129,795 | Washington County | 129,795 | 0 | Kent County | 173,495 | 43,700 |
| South Carolina | 46 | 60,581.5 | Cherokee County | 58,275 | -2,306.5 | Darlington County | 62,888 | 2,306.5 |
| South Dakota | 66 | 5,351.5 | Kingsbury County | 5,284 | -67.5 | Dewey County | 5,419 | 67.5 |
| Tennessee | 95 | 32,896 | Henry County | 32,896 | 0 | Claiborne County | 33,229 | 333 |
| Texas | 254 | 18,916 | Andrews County | 18,914 | -2 | Bosque County | 18,918 | 2 |
| Utah | 29 | 20,856 | Duchesne County | 20,856 | 0 | Carbon County | 20,680 | -176 |
| Vermont | 14 | 37,339 | Bennington County | 36,630 | -709 | Addison County | 38,048 | 709 |
| Virginia | 133 | 28,022 | New Kent County | 28,022 | 0 | Wythe County | 27,983 | -39 |
| Washington | 39 | 71,165 | Mason County | 71,165 | 0 | Grays Harbor County | 78,144 | 6,979 |
| West Virginia | 55 | 21,142 | Brooke County | 21,142 | 0 | Mingo County | 21,455 | 313 |
| Wisconsin | 72 | 42,067 | Shawano County | 41,560 | -507 | Marinette County | 42,574 | 507 |
| Wyoming | 23 | 14,013 | Carbon County | 14,013 | 0 | Converse County | 13,824 | -189 |

Total: 100 counties (2 per state × 50 states).
