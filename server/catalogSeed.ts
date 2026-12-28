import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kv } from './store.js';
import { products, prices, priceId } from './data.js';
import type { Packing, Price, Product, RangeType } from '../src/domain/types.js';

/**
 * Starter catalogue of common Indian-market brands so suggestions work from day one.
 * No prices: they differ by state and supplier, so they are entered in Catalog (O15: never guessed).
 * Loaded once; deleting an item afterwards keeps it deleted. Companies are best knowledge: check them.
 */
type Size = [size_name: string | null, ml: number, cases: number[], packing?: Packing];

const NIP: Size = ['Nip', 90, [96]];
const QUARTER: Size = ['Quarter', 180, [48]];
const PINT: Size = ['Pint', 375, [24]];
const FULL: Size = ['Full', 750, [12]];
const LITRE: Size = ['Litre', 1000, [9]];

const S = {
  regular: [NIP, QUARTER, PINT, FULL],
  premium: [QUARTER, PINT, FULL, LITRE],
  imported: [FULL, LITRE],
  beer: [[null, 650, [12], 'Bottle'], [null, 330, [24], 'Bottle'], [null, 500, [24], 'Can']] as Size[],
  wine: [FULL, PINT],
};

// [company, brand, category, range type, sizes]
const BRANDS: [string, string, string, RangeType | null, Size[]][] = [
  // Whiskey
  ['United Spirits', "McDowell's No.1", 'Whiskey', 'Regular', S.regular],
  ['United Spirits', 'Royal Challenge', 'Whiskey', 'Regular', S.regular],
  ['United Spirits', 'Signature', 'Whiskey', 'Regular', S.premium],
  ['United Spirits', 'Antiquity Blue', 'Whiskey', 'Regular', S.premium],
  ['Pernod Ricard India', 'Royal Stag', 'Whiskey', 'Regular', S.regular],
  ['Pernod Ricard India', 'Royal Stag Barrel Select', 'Whiskey', 'Regular', S.premium],
  ['Pernod Ricard India', "Blenders Pride", 'Whiskey', 'Regular', S.premium],
  ['Tilaknagar Industries', 'Imperial Blue', 'Whiskey', 'Regular', S.regular],
  ['Allied Blenders and Distillers', "Officer's Choice", 'Whiskey', 'Regular', S.regular],
  ['Allied Blenders and Distillers', "Officer's Choice Blue", 'Whiskey', 'Regular', S.regular],
  ['Allied Blenders and Distillers', 'Sterling Reserve B7', 'Whiskey', 'Regular', S.regular],
  ['Allied Blenders and Distillers', 'Sterling Reserve B10', 'Whiskey', 'Regular', S.premium],
  ['Radico Khaitan', '8PM', 'Whiskey', 'Regular', S.regular],
  ['Radico Khaitan', '8PM Premium Black', 'Whiskey', 'Regular', S.regular],
  ['Radico Khaitan', 'Rampur Single Malt', 'Whiskey', 'Regular', [FULL]],
  ['John Distilleries', 'Original Choice', 'Whiskey', 'Regular', S.regular],
  ['John Distilleries', 'Paul John Brilliance', 'Whiskey', 'Regular', [FULL]],
  ['Amrut Distilleries', 'Amrut Fusion', 'Whiskey', 'Regular', [FULL]],
  ['Pernod Ricard India', 'Jameson', 'Whiskey', 'Imported', S.imported],
  ['Brown-Forman', "Jack Daniel's Old No.7", 'Whiskey', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Jim Beam White', 'Whiskey', 'Imported', S.imported],
  ['United Spirits', 'Bagpiper', 'Whiskey', 'Regular', S.regular],
  ['United Spirits', 'Director Special', 'Whiskey', 'Regular', S.regular],
  ['United Spirits', 'DSP Black', 'Whiskey', 'Regular', S.regular],
  ['United Spirits', 'Royal Challenge American Pride', 'Whiskey', 'Regular', S.premium],
  ['United Spirits', 'Signature Premier', 'Whiskey', 'Regular', S.premium],
  ['United Spirits', 'Signature Rare Aged', 'Whiskey', 'Regular', S.premium],
  ['United Spirits', 'Godawan 01', 'Whiskey', 'Regular', S.imported],
  ['United Spirits', 'Godawan 02', 'Whiskey', 'Regular', S.imported],
  ['United Spirits', 'Epitome Reserve', 'Whiskey', 'Regular', S.imported],
  ['Pernod Ricard India', 'Blenders Pride Reserve Collection', 'Whiskey', 'Regular', S.premium],
  ['Pernod Ricard India', 'Longitude 77', 'Whiskey', 'Regular', S.imported],
  ['Allied Blenders and Distillers', 'ICONiQ White', 'Whiskey', 'Regular', S.regular],
  ['Allied Blenders and Distillers', 'Jolly Roger', 'Whiskey', 'Regular', S.regular],
  ['Allied Blenders and Distillers', 'Kyron', 'Whiskey', 'Regular', S.premium],
  ['Radico Khaitan', 'Royal Ranthambore Heritage Collection', 'Whiskey', 'Regular', S.premium],
  ['Radico Khaitan', 'After Dark', 'Whiskey', 'Regular', S.regular],
  ['Radico Khaitan', 'Rampur Select', 'Whiskey', 'Regular', S.imported],
  ['Radico Khaitan', 'Rampur Double Cask', 'Whiskey', 'Regular', S.imported],
  ['Piccadily Distilleries', 'Indri Trini', 'Whiskey', 'Regular', S.imported],
  ['Piccadily Distilleries', 'Indri Dru', 'Whiskey', 'Regular', S.imported],
  ['John Distilleries', 'Paul John Edited', 'Whiskey', 'Regular', S.imported],
  ['John Distilleries', 'Paul John Bold', 'Whiskey', 'Regular', S.imported],
  ['John Distilleries', 'Paul John Nirvana', 'Whiskey', 'Regular', S.imported],
  ['John Distilleries', 'Paul John Classic Select Cask', 'Whiskey', 'Regular', S.imported],
  ['Amrut Distilleries', 'Amrut Indian Single Malt', 'Whiskey', 'Regular', S.imported],
  ['Amrut Distilleries', 'Amrut Peated', 'Whiskey', 'Regular', S.imported],
  ['Amrut Distilleries', 'Amalgam', 'Whiskey', 'Regular', S.imported],
  ['Amrut Distilleries', 'MaQintosh', 'Whiskey', 'Regular', S.regular],
  ['DeVANS Modern Breweries', 'GianChand', 'Whiskey', 'Regular', S.imported],
  ['Modi Distillery', 'Rockford Reserve', 'Whiskey', 'Regular', S.premium],
  ['Modi Distillery', 'Rockford Classic', 'Whiskey', 'Regular', S.regular],
  ['Som Distilleries', 'Hunter', 'Whiskey', 'Regular', S.regular],
  ['Mohan Meakin', 'Solan No.1', 'Whiskey', 'Regular', S.regular],
  ['Khoday India', 'Peter Scot', 'Whiskey', 'Regular', S.premium],
  ['Jagatjit Industries', 'Aristocrat', 'Whiskey', 'Regular', S.regular],
  ['Jagatjit Industries', 'Aristocrat Premium', 'Whiskey', 'Regular', S.regular],
  ['Jagatjit Industries', 'AC Black', 'Whiskey', 'Regular', S.regular],
  ['Khemani Group', 'Royal Oak', 'Whiskey', 'Regular', S.regular],
  ['Suntory Global Spirits', 'Oaksmith International', 'Whiskey', 'Regular', S.premium],
  ['Suntory Global Spirits', 'Oaksmith Gold', 'Whiskey', 'Regular', S.premium],
  ['Suntory Global Spirits', "Maker's Mark", 'Whiskey', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Knob Creek', 'Whiskey', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Hibiki Harmony', 'Whiskey', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Yamazaki 12', 'Whiskey', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Toki', 'Whiskey', 'Imported', S.imported],
  ['Brown-Forman', "Jack Daniel's Honey", 'Whiskey', 'Imported', S.imported],
  ['Brown-Forman', "Jack Daniel's Gentleman Jack", 'Whiskey', 'Imported', S.imported],
  ['Brown-Forman', 'Woodford Reserve', 'Whiskey', 'Imported', S.imported],
  ['Campari Group', 'Wild Turkey 101', 'Whiskey', 'Imported', S.imported],
  ['Pernod Ricard India', 'Jameson Black Barrel', 'Whiskey', 'Imported', S.imported],
  ['Pernod Ricard India', 'Jameson Stout Edition', 'Whiskey', 'Imported', S.imported],
  ['Sazerac', 'Buffalo Trace', 'Whiskey', 'Imported', S.imported],
  ['Proximo Spirits', 'Bushmills Original', 'Whiskey', 'Imported', S.imported],
  // Scotch
  ['Diageo', 'Johnnie Walker Red Label', 'Scotch', 'Imported', [QUARTER, PINT, FULL, LITRE]],
  ['Diageo', 'Johnnie Walker Black Label', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Johnnie Walker Double Black', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Black & White', 'Scotch', 'Regular', S.premium],
  ['Diageo', 'Vat 69', 'Scotch', 'Regular', S.premium],
  ['United Spirits', 'Black Dog Centenary', 'Scotch', 'Regular', S.premium],
  ['Pernod Ricard India', '100 Pipers', 'Scotch', 'Regular', S.premium],
  ['Pernod Ricard India', "Ballantine's Finest", 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'Chivas Regal 12', 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'The Glenlivet 12', 'Scotch', 'Imported', [FULL]],
  ['Suntory Global Spirits', "Teacher's Highland Cream", 'Scotch', 'Regular', S.premium],
  ['William Grant & Sons', 'Glenfiddich 12', 'Scotch', 'Imported', [FULL]],
  ['United Spirits', 'Black Dog Triple Gold Reserve', 'Scotch', 'Regular', S.premium],
  ['United Spirits', 'Black Dog 14', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Johnnie Walker Blonde', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Johnnie Walker Gold Label Reserve', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Johnnie Walker Green Label', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Johnnie Walker 18', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Johnnie Walker Blue Label', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Singleton of Glendullan 12', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Talisker 10', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Lagavulin 16', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Oban 14', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Cardhu 12', 'Scotch', 'Imported', S.imported],
  ['Diageo', 'Haig Gold Label', 'Scotch', 'Regular', S.premium],
  ['Diageo', 'J&B Rare', 'Scotch', 'Imported', S.imported],
  ['Diageo', "Buchanan's 12", 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', '100 Pipers 12', 'Scotch', 'Regular', S.premium],
  ['Pernod Ricard India', '100 Pipers 8', 'Scotch', 'Regular', S.premium],
  ['Pernod Ricard India', 'Passport Scotch', 'Scotch', 'Regular', S.premium],
  ['Pernod Ricard India', 'Something Special', 'Scotch', 'Regular', S.premium],
  ['Pernod Ricard India', "Ballantine's 12", 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', "Ballantine's 17", 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'Chivas Regal XV', 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'Chivas Regal 18', 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'The Glenlivet 15', 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'The Glenlivet 18', 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'Aberlour 12', 'Scotch', 'Imported', S.imported],
  ['Pernod Ricard India', 'Royal Salute 21', 'Scotch', 'Imported', S.imported],
  ['Suntory Global Spirits', "Teacher's 50", 'Scotch', 'Regular', S.premium],
  ['Suntory Global Spirits', "Teacher's Origin", 'Scotch', 'Regular', S.premium],
  ['Suntory Global Spirits', 'Laphroaig 10', 'Scotch', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Bowmore 12', 'Scotch', 'Imported', S.imported],
  ['William Grant & Sons', "Grant's Distinction", 'Scotch', 'Regular', S.premium],
  ['William Grant & Sons', "Grant's Triple Wood", 'Scotch', 'Imported', S.imported],
  ['William Grant & Sons', 'Monkey Shoulder', 'Scotch', 'Imported', S.imported],
  ['William Grant & Sons', 'Glenfiddich 15', 'Scotch', 'Imported', S.imported],
  ['William Grant & Sons', 'Glenfiddich 18', 'Scotch', 'Imported', S.imported],
  ['William Grant & Sons', 'The Balvenie 12 DoubleWood', 'Scotch', 'Imported', S.imported],
  ['Bacardi', "Dewar's White Label", 'Scotch', 'Imported', S.imported],
  ['Bacardi', "Dewar's 12", 'Scotch', 'Imported', S.imported],
  ['Bacardi', "Dewar's 15", 'Scotch', 'Imported', S.imported],
  ['Bacardi', "Dewar's 18", 'Scotch', 'Imported', S.imported],
  ['Bacardi', "William Lawson's", 'Scotch', 'Regular', S.premium],
  ['Bacardi', 'Aberfeldy 12', 'Scotch', 'Imported', S.imported],
  ['LVMH', 'Glenmorangie Original', 'Scotch', 'Imported', S.imported],
  ['LVMH', 'Ardbeg 10', 'Scotch', 'Imported', S.imported],
  ['Edrington', 'The Macallan 12 Double Cask', 'Scotch', 'Imported', S.imported],
  ['Edrington', 'The Famous Grouse', 'Scotch', 'Imported', S.imported],
  ['Whyte & Mackay', 'The Dalmore 12', 'Scotch', 'Imported', S.imported],
  ['Whyte & Mackay', 'Jura 10', 'Scotch', 'Imported', S.imported],
  ['Brown-Forman', 'The GlenDronach 12', 'Scotch', 'Imported', S.imported],
  ['Brown-Forman', 'Benriach 10', 'Scotch', 'Imported', S.imported],
  ['Loch Lomond Group', 'Glen Scotia Double Cask', 'Scotch', 'Imported', S.imported],
  // Vodka
  ['Radico Khaitan', 'Magic Moments', 'Vodka', 'Regular', S.regular],
  ['Radico Khaitan', 'Magic Moments Verve', 'Vodka', 'Regular', S.premium],
  ['Diageo', 'Smirnoff', 'Vodka', 'Regular', S.premium],
  ['United Spirits', 'Romanov', 'Vodka', 'Regular', S.regular],
  ['United Spirits', 'White Mischief', 'Vodka', 'Regular', S.regular],
  ['Pernod Ricard India', 'Absolut', 'Vodka', 'Imported', S.imported],
  ['Bacardi', 'Eristoff', 'Vodka', 'Regular', S.premium],
  ['Bacardi', 'Grey Goose', 'Vodka', 'Imported', S.imported],
  ['Radico Khaitan', 'Magic Moments Dazzle', 'Vodka', 'Regular', S.premium],
  ['Radico Khaitan', 'Magic Moments Remix', 'Vodka', 'Regular', S.regular],
  ['United Spirits', 'White Mischief Green Apple', 'Vodka', 'Regular', S.regular],
  ['United Spirits', 'Fuel', 'Vodka', 'Regular', S.regular],
  ['Pernod Ricard India', 'Absolut Elyx', 'Vodka', 'Imported', S.imported],
  ['Pernod Ricard India', 'Absolut Citron', 'Vodka', 'Imported', S.imported],
  ['Diageo', 'Ciroc', 'Vodka', 'Imported', S.imported],
  ['Diageo', 'Ketel One', 'Vodka', 'Imported', S.imported],
  ['LVMH', 'Belvedere', 'Vodka', 'Imported', S.imported],
  ['NV Group', 'Smoke Lab Classic', 'Vodka', 'Regular', S.premium],
  ['NV Group', 'Smoke Lab Aniseed', 'Vodka', 'Regular', S.premium],
  ['NV Group', 'Smoke Lab Saffron', 'Vodka', 'Regular', S.premium],
  ['Allied Blenders and Distillers', 'Wodka Gorbatschow', 'Vodka', 'Regular', S.regular],
  ['Stoli Group', 'Stolichnaya', 'Vodka', 'Imported', S.imported],
  ['Campari Group', 'SKYY Vodka', 'Vodka', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Haku Vodka', 'Vodka', 'Imported', S.imported],
  ['Sazerac', 'Svedka', 'Vodka', 'Imported', S.imported],
  ['Tilaknagar Industries', 'Shotz', 'Vodka', 'Regular', S.regular],
  ['Modi Distillery', 'Arctic Vodka', 'Vodka', 'Regular', S.regular],
  ['Roust', 'Russian Standard', 'Vodka', 'Imported', S.imported],
  // Gin
  ['Diageo', "Gordon's", 'Gin', 'Imported', S.imported],
  ['Diageo', 'Tanqueray', 'Gin', 'Imported', S.imported],
  ['Bacardi', 'Bombay Sapphire', 'Gin', 'Imported', S.imported],
  ['Pernod Ricard India', 'Beefeater', 'Gin', 'Imported', S.imported],
  ['Nao Spirits', 'Greater Than', 'Gin', 'Regular', [FULL]],
  ['United Spirits', 'Blue Riband', 'Gin', 'Regular', S.regular],
  ['Nao Spirits', 'Hapusa', 'Gin', 'Regular', S.imported],
  ['Third Eye Distillery', 'Stranger & Sons', 'Gin', 'Regular', S.imported],
  ['Radico Khaitan', 'Jaisalmer Indian Craft Gin', 'Gin', 'Regular', S.imported],
  ['Spaceman Spirits Lab', 'Samsara', 'Gin', 'Regular', S.imported],
  ['Fullarton Distilleries', 'Pumori', 'Gin', 'Regular', S.imported],
  ['Goa Brewing Co', 'Jin Jiji', 'Gin', 'Regular', S.imported],
  ['Anand Distillery', 'Terai', 'Gin', 'Regular', S.imported],
  ['Diageo', 'Tanqueray No. Ten', 'Gin', 'Imported', S.imported],
  ['Diageo', 'Tanqueray Rangpur', 'Gin', 'Imported', S.imported],
  ['William Grant & Sons', "Hendrick's", 'Gin', 'Imported', S.imported],
  ['Pernod Ricard India', 'Monkey 47', 'Gin', 'Imported', S.imported],
  ['Pernod Ricard India', 'Malfy', 'Gin', 'Imported', S.imported],
  ['Pernod Ricard India', 'Beefeater Pink', 'Gin', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Roku Gin', 'Gin', 'Imported', S.imported],
  ['Bacardi', 'Bombay Bramble', 'Gin', 'Imported', S.imported],
  ['Campari Group', 'Bulldog Gin', 'Gin', 'Imported', S.imported],
  ['Proximo Spirits', 'The Botanist', 'Gin', 'Imported', S.imported],
  ['Niche Drinks', 'Tickle', 'Gin', 'Regular', S.imported],
  ['Som Distilleries', 'White Fox', 'Gin', 'Regular', S.regular],
  // Rum
  ['Mohan Meakin', 'Old Monk', 'Rum', 'Regular', S.regular],
  ['United Spirits', "McDowell's No.1 Celebration", 'Rum', 'Regular', S.regular],
  ['Bacardi', 'Bacardi Carta Blanca', 'Rum', 'Regular', S.premium],
  ['Bacardi', 'Bacardi Black', 'Rum', 'Regular', S.premium],
  ['Diageo', 'Captain Morgan', 'Rum', 'Regular', S.premium],
  ['Radico Khaitan', 'Contessa', 'Rum', 'Regular', S.regular],
  ['Mohan Meakin', 'Old Monk Gold Reserve', 'Rum', 'Regular', S.premium],
  ['Mohan Meakin', 'Old Monk Supreme', 'Rum', 'Regular', S.premium],
  ['Mohan Meakin', 'Old Monk White', 'Rum', 'Regular', S.regular],
  ['Mohan Meakin', 'Old Monk Legend', 'Rum', 'Regular', S.premium],
  ['Mohan Meakin', 'Old Monk Coffee', 'Rum', 'Regular', S.regular],
  ['Bacardi', 'Bacardi Limon', 'Rum', 'Regular', S.premium],
  ['Bacardi', 'Bacardi Apple', 'Rum', 'Regular', S.premium],
  ['Bacardi', 'Bacardi Mango Chilli', 'Rum', 'Regular', S.premium],
  ['Bacardi', 'Bacardi Ginger', 'Rum', 'Regular', S.premium],
  ['Bacardi', 'Bacardi Reserva Ocho', 'Rum', 'Imported', S.imported],
  ['Diageo', 'Captain Morgan Spiced', 'Rum', 'Regular', S.premium],
  ['Diageo', 'Zacapa 23', 'Rum', 'Imported', S.imported],
  ['Khoday India', 'Hercules XXX', 'Rum', 'Regular', S.regular],
  ['Amrut Distilleries', 'Old Port', 'Rum', 'Regular', S.regular],
  ['Amrut Distilleries', 'Two Indies', 'Rum', 'Regular', S.imported],
  ['Fullarton Distilleries', 'Segredo Aldeia', 'Rum', 'Regular', S.imported],
  ['Third Eye Distillery', 'Short Story White Rum', 'Rum', 'Regular', S.imported],
  ['Piccadily Distilleries', 'Camikara 8 YO', 'Rum', 'Regular', S.imported],
  ['Maka Zai', 'Maka Zai White', 'Rum', 'Regular', S.imported],
  ['Maka Zai', 'Maka Zai Gold', 'Rum', 'Regular', S.imported],
  ['Pernod Ricard India', 'Havana Club 3', 'Rum', 'Imported', S.imported],
  ['Pernod Ricard India', 'Havana Club 7', 'Rum', 'Imported', S.imported],
  ['Pernod Ricard India', 'Malibu', 'Rum', 'Imported', S.imported],
  ['Som Distilleries', 'Black Fort', 'Rum', 'Regular', S.regular],
  ['Tilaknagar Industries', 'Madira', 'Rum', 'Regular', S.regular],
  ['United Spirits', 'Green Label', 'Rum', 'Regular', S.regular],
  // Brandy
  ["United Spirits", "McDowell's No.1 Brandy", 'Brandy', 'Regular', S.regular],
  ['Tilaknagar Industries', 'Mansion House', 'Brandy', 'Regular', S.regular],
  ['Tilaknagar Industries', 'Courrier Napoleon', 'Brandy', 'Regular', S.regular],
  ['John Distilleries', 'Honey Bee', 'Brandy', 'Regular', S.regular],
  ['Allied Blenders and Distillers', "Officer's Choice Brandy", 'Brandy', 'Regular', S.regular],
  ['Radico Khaitan', 'Morpheus XO', 'Brandy', 'Regular', S.premium],
  ['Radico Khaitan', 'Morpheus Blue', 'Brandy', 'Regular', S.premium],
  ['Radico Khaitan', 'Whytehall', 'Brandy', 'Regular', S.regular],
  ['Tilaknagar Industries', 'Mansion House Gold', 'Brandy', 'Regular', S.regular],
  ['Tilaknagar Industries', 'Mansion House Reserve', 'Brandy', 'Regular', S.premium],
  ['Tilaknagar Industries', 'Monarch', 'Brandy', 'Regular', S.regular],
  ['Allied Blenders and Distillers', 'Kyron Premium Brandy', 'Brandy', 'Regular', S.premium],
  ['United Spirits', "McDowell's No.1 VSOP", 'Brandy', 'Regular', S.regular],
  ['United Spirits', 'Gold Riband', 'Brandy', 'Regular', S.regular],
  ['SNJ Distillers', 'SNJ 10000', 'Brandy', 'Regular', S.regular],
  ['SNJ Distillers', 'British Empire', 'Brandy', 'Regular', S.regular],
  ['Kals Distilleries', 'Accord', 'Brandy', 'Regular', S.regular],
  ['Mohan Meakin', 'Old Monk Brandy', 'Brandy', 'Regular', S.regular],
  ['John Distilleries', 'Roulette', 'Brandy', 'Regular', S.regular],
  ['John Distilleries', 'Original Choice Brandy', 'Brandy', 'Regular', S.regular],
  ['Khoday India', 'Sovereign', 'Brandy', 'Regular', S.regular],
  ['LVMH', 'Hennessy VS', 'Brandy', 'Imported', S.imported],
  ['LVMH', 'Hennessy VSOP', 'Brandy', 'Imported', S.imported],
  ['Remy Cointreau', 'Remy Martin VSOP', 'Brandy', 'Imported', S.imported],
  ['Pernod Ricard India', 'Martell VS', 'Brandy', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Courvoisier VS', 'Brandy', 'Imported', S.imported],
  ['St-Remy', 'St-Remy VSOP', 'Brandy', 'Imported', S.imported],
  ['Bardinet', 'Bardinet VSOP', 'Brandy', 'Imported', S.imported],
  // Tequila, Soju
  ['Becle', 'Jose Cuervo Especial', 'Tequila', 'Imported', [FULL]],
  ['HiteJinro', 'Jinro Chamisul', 'Soju', 'Imported', [[null, 360, [20], 'Bottle']]],
  ['Diageo', 'Don Julio Blanco', 'Tequila', 'Imported', S.imported],
  ['Diageo', 'Don Julio Reposado', 'Tequila', 'Imported', S.imported],
  ['Diageo', 'Don Julio Anejo', 'Tequila', 'Imported', S.imported],
  ['Bacardi', 'Patron Silver', 'Tequila', 'Imported', S.imported],
  ['Bacardi', 'Patron Reposado', 'Tequila', 'Imported', S.imported],
  ['Bacardi', 'Patron Anejo', 'Tequila', 'Imported', S.imported],
  ['Brown-Forman', 'El Jimador Blanco', 'Tequila', 'Imported', S.imported],
  ['Brown-Forman', 'Herradura Reposado', 'Tequila', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Sauza Silver', 'Tequila', 'Imported', S.imported],
  ['Suntory Global Spirits', 'Sauza Gold', 'Tequila', 'Imported', S.imported],
  ['Pernod Ricard India', 'Olmeca Altos Plata', 'Tequila', 'Imported', S.imported],
  ['Campari Group', 'Espolon Blanco', 'Tequila', 'Imported', S.imported],
  ['Becle', '1800 Silver', 'Tequila', 'Imported', S.imported],
  ['Becle', '1800 Reposado', 'Tequila', 'Imported', S.imported],
  ['DesmondJi', 'DesmondJi 51% Agave', 'Tequila', 'Regular', S.imported],
  ['DesmondJi', 'DesmondJi 100% Agave', 'Tequila', 'Regular', S.imported],
  // Wine
  ['Sula Vineyards', 'Sula Brut', 'Wine', 'Regular', [FULL]],
  ['Sula Vineyards', 'Sula Chenin Blanc', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Sauvignon Blanc', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Shiraz Cabernet', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Dindori Reserve Shiraz', 'Wine', 'Regular', [FULL]],
  ['Grover Zampa', 'Grover La Reserve', 'Wine', 'Regular', [FULL]],
  ['Fratelli', 'Fratelli Classic Sangiovese', 'Wine', 'Regular', [FULL]],
  ['Pernod Ricard India', "Jacob's Creek Shiraz Cabernet", 'Wine', 'Imported', [FULL]],
  ['Sula Vineyards', 'Sula Riesling', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Zinfandel Rose', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Satori Merlot', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Cabernet Shiraz', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Brut Tropicale', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Sula Seco', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Rasa Shiraz', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Rasa Cabernet Sauvignon', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'The Source Grenache Rose', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'The Source Sauvignon Blanc Reserve', 'Wine', 'Regular', S.wine],
  ['Sula Vineyards', 'Dia Sparkler', 'Wine', 'Regular', S.wine],
  ['Grover Zampa', 'Grover Art Collection Sauvignon Blanc', 'Wine', 'Regular', S.wine],
  ['Grover Zampa', 'Grover Art Collection Shiraz', 'Wine', 'Regular', S.wine],
  ['Grover Zampa', 'Grover Art Collection Cabernet Shiraz', 'Wine', 'Regular', S.wine],
  ['Grover Zampa', 'Grover Soiree Brut', 'Wine', 'Regular', S.wine],
  ['Grover Zampa', 'Grover One Tree Hill', 'Wine', 'Regular', S.wine],
  ['Grover Zampa', 'Grover Vijay Amritraj Reserve', 'Wine', 'Regular', S.wine],
  ['Fratelli', 'Fratelli Sette', 'Wine', 'Regular', S.wine],
  ['Fratelli', 'Fratelli M/S Red', 'Wine', 'Regular', S.wine],
  ['Fratelli', 'Fratelli M/S White', 'Wine', 'Regular', S.wine],
  ['Fratelli', 'Fratelli Chenin Blanc', 'Wine', 'Regular', S.wine],
  ['Fratelli', 'Fratelli Cabernet Franc Shiraz', 'Wine', 'Regular', S.wine],
  ['Fratelli', 'Fratelli Noi Sparkling', 'Wine', 'Regular', S.wine],
  ['Fratelli', "Fratelli J'Noon", 'Wine', 'Regular', S.wine],
  ['York Winery', 'York Arros', 'Wine', 'Regular', S.wine],
  ['York Winery', 'York Shiraz', 'Wine', 'Regular', S.wine],
  ['York Winery', 'York Chenin Blanc', 'Wine', 'Regular', S.wine],
  ['Big Banyan', 'Big Banyan Merlot', 'Wine', 'Regular', S.wine],
  ['Big Banyan', 'Big Banyan Shiraz', 'Wine', 'Regular', S.wine],
  ['Big Banyan', 'Big Banyan Sauvignon Blanc', 'Wine', 'Regular', S.wine],
  ['Big Banyan', 'Big Banyan Bellissima', 'Wine', 'Regular', S.wine],
  ['KRSMA Estates', 'KRSMA Cabernet Sauvignon', 'Wine', 'Regular', S.wine],
  ['KRSMA Estates', 'KRSMA Sauvignon Blanc', 'Wine', 'Regular', S.wine],
  ['Four Seasons Wines', 'Four Seasons Barrique Reserve Shiraz', 'Wine', 'Regular', S.wine],
  ['Four Seasons Wines', 'Four Seasons Chenin Blanc', 'Wine', 'Regular', S.wine],
  ['Pernod Ricard India', "Jacob's Creek Chardonnay", 'Wine', 'Imported', S.wine],
  ['Pernod Ricard India', "Jacob's Creek Classic Shiraz", 'Wine', 'Imported', S.wine],
  ['Pernod Ricard India', 'Campo Viejo Tempranillo', 'Wine', 'Imported', S.wine],
  ['LVMH', 'Moet & Chandon Imperial Brut', 'Wine', 'Imported', S.wine],
  ['LVMH', 'Veuve Clicquot Yellow Label', 'Wine', 'Imported', S.wine],
  ['LVMH', 'Chandon Brut', 'Wine', 'Regular', S.wine],
  ['LVMH', 'Chandon Rose', 'Wine', 'Regular', S.wine],
  ['Accolade Wines', 'Hardys Stamp Shiraz Cabernet', 'Wine', 'Imported', S.wine],
  ['Treasury Wine Estates', 'Penfolds Koonunga Hill', 'Wine', 'Imported', S.wine],
  ['Yellow Tail', 'Yellow Tail Shiraz', 'Wine', 'Imported', S.wine],
  ['Mateus', 'Mateus Rose', 'Wine', 'Imported', S.wine],
  // Beer
  ['United Breweries', 'Kingfisher Premium', 'Beer', null, S.beer],
  ['United Breweries', 'Kingfisher Strong', 'Beer', null, S.beer],
  ['United Breweries', 'Kingfisher Ultra', 'Beer', null, S.beer],
  ['United Breweries', 'Heineken', 'Beer', null, S.beer],
  ['AB InBev India', 'Budweiser', 'Beer', null, S.beer],
  ['AB InBev India', 'Budweiser Magnum', 'Beer', null, S.beer],
  ['AB InBev India', 'Haywards 5000', 'Beer', null, S.beer],
  ['AB InBev India', 'Knock Out', 'Beer', null, S.beer],
  ['AB InBev India', 'Corona Extra', 'Beer', 'Imported', [[null, 330, [24], 'Bottle']]],
  ['AB InBev India', 'Hoegaarden', 'Beer', null, [[null, 330, [24], 'Bottle'], [null, 500, [24], 'Can']]],
  ['Carlsberg India', 'Tuborg Green', 'Beer', null, S.beer],
  ['Carlsberg India', 'Tuborg Strong', 'Beer', null, S.beer],
  ['Carlsberg India', 'Carlsberg Elephant', 'Beer', null, S.beer],
  ['Carlsberg India', 'Carlsberg Smooth', 'Beer', null, S.beer],
  ['B9 Beverages', 'Bira 91 White', 'Beer', null, [[null, 330, [24], 'Bottle'], [null, 500, [24], 'Can']]],
  ['B9 Beverages', 'Bira 91 Boom Strong', 'Beer', null, [[null, 650, [12], 'Bottle'], [null, 500, [24], 'Can']]],
  ['United Breweries', 'Kingfisher Ultra Max', 'Beer', null, S.beer],
  ['United Breweries', 'Kingfisher Ultra Witbier', 'Beer', null, S.beer],
  ['United Breweries', 'Kingfisher Blue', 'Beer', null, S.beer],
  ['United Breweries', 'Kingfisher Storm', 'Beer', null, S.beer],
  ['United Breweries', 'London Pilsner', 'Beer', null, S.beer],
  ['United Breweries', 'Kalyani Black Label', 'Beer', null, S.beer],
  ['United Breweries', 'Amstel', 'Beer', null, S.beer],
  ['United Breweries', 'Heineken Silver', 'Beer', null, S.beer],
  ['United Breweries', 'Bullet', 'Beer', null, S.beer],
  ['United Breweries', 'Zingaro', 'Beer', null, S.beer],
  ['AB InBev India', 'Budweiser Magnum Double Barrel', 'Beer', null, S.beer],
  ['AB InBev India', "Foster's", 'Beer', null, S.beer],
  ['AB InBev India', "Foster's Strong", 'Beer', null, S.beer],
  ['AB InBev India', 'Royal Challenge Beer', 'Beer', null, S.beer],
  ['AB InBev India', 'Stella Artois', 'Beer', 'Imported', S.beer],
  ['AB InBev India', "Beck's Ice", 'Beer', null, S.beer],
  ['AB InBev India', 'Leffe Blonde', 'Beer', 'Imported', S.beer],
  ['Carlsberg India', 'Tuborg Classic', 'Beer', null, S.beer],
  ['Carlsberg India', 'Tuborg Ice Draft', 'Beer', null, S.beer],
  ['Carlsberg India', 'Carlsberg All Malt', 'Beer', null, S.beer],
  ['Carlsberg India', '1664 Blanc', 'Beer', 'Imported', S.beer],
  ['B9 Beverages', 'Bira 91 Blonde', 'Beer', null, S.beer],
  ['B9 Beverages', 'Bira 91 Rise', 'Beer', null, S.beer],
  ['B9 Beverages', 'Bira 91 Gold', 'Beer', null, S.beer],
  ['B9 Beverages', 'Bira 91 Superfresh', 'Beer', null, S.beer],
  ['B9 Beverages', 'Bira 91 IPA', 'Beer', null, S.beer],
  ['DeVANS Modern Breweries', 'Godfather Super 8', 'Beer', null, S.beer],
  ['DeVANS Modern Breweries', 'Godfather Legendary', 'Beer', null, S.beer],
  ['DeVANS Modern Breweries', 'Six Fields', 'Beer', null, S.beer],
  ['Som Distilleries', 'Hunter Strong', 'Beer', null, S.beer],
  ['Som Distilleries', 'Black Fort Strong', 'Beer', null, S.beer],
  ['Som Distilleries', 'Power Cool', 'Beer', null, S.beer],
  ['Som Distilleries', 'Woodpecker', 'Beer', null, S.beer],
  ['Simba Craft Beer', 'Simba Wit', 'Beer', null, S.beer],
  ['Simba Craft Beer', 'Simba Strong', 'Beer', null, S.beer],
  ['Simba Craft Beer', 'Simba Stout', 'Beer', null, S.beer],
  ['White Owl', 'White Owl Spark', 'Beer', null, S.beer],
  ['White Owl', 'White Owl Diablo', 'Beer', null, S.beer],
  ['White Owl', 'White Owl Spike', 'Beer', null, S.beer],
  ['Kati Patang', 'Kati Patang Zesty Amber', 'Beer', null, S.beer],
  ['Kati Patang', 'Kati Patang Snappy Wheat', 'Beer', null, S.beer],
  ['Goa Brewing Co', 'Eight Finger Eddie', 'Beer', null, S.beer],
  ['Geist Brewing', 'Geist Witty Wit', 'Beer', null, S.beer],
  ['Maka di', 'Maka di Belgian Blanche', 'Beer', null, S.beer],
  ['Toit Brewpub', 'Toit Tintin Toit', 'Beer', null, S.beer],
  ['Asahi', 'Asahi Super Dry', 'Beer', 'Imported', S.beer],
  ['Molson Coors', 'Thunderbolt', 'Beer', null, S.beer],
  ['Molson Coors', 'Miller Ace', 'Beer', null, S.beer],
  ['SNJ Breweries', 'British Empire Beer', 'Beer', null, S.beer],
  ['Sona Beverages', 'Bro Code', 'Beer', null, S.beer],
  ['Kals Breweries', 'Kals Strong', 'Beer', null, S.beer],
  ['Medusa Beverages', 'Medusa', 'Beer', null, S.beer],
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function starterProducts(): Product[] {
  return BRANDS.flatMap(([company, brand, category, type, sizes]) => sizes.map(([size_name, ml, cases, packing = 'Bottle']) => {
    const pk = category === 'Beer' || packing === 'Can' ? ` ${packing}` : '';
    return {
      id: `c-${slug(brand)}-${ml}${packing === 'Can' ? '-can' : ''}`,
      sku: `${slug(brand).toUpperCase().slice(0, 12)}-${ml}${packing === 'Can' ? 'C' : ''}`,
      company, brand, category, type, packing,
      name: `${brand}${size_name ? ` ${size_name}` : ''} ${ml} ml${pk}`,
      size_name, volume_ml: ml, case_sizes: cases,
    };
  }));
}

const flags = kv<{ catalog_v1?: boolean; catalog_v2?: boolean; export_v1?: boolean; export_prices_v1?: boolean }>('seed_flags', {});

export function seedCatalog() {
  if (process.env.SEED_CATALOG === 'false') return;
  if (!flags.get().catalog_v2) {
    const add = starterProducts().filter(p => !products.get(p.id));
    products.replace([...products.all(), ...add]); // one write, not one per product
    flags.set({ ...flags.get(), catalog_v2: true });
    console.log(`[seed] starter catalogue: ${add.length} products added`);
  }
  seedExport();
}

// ---------- Bottle_detector catalogue export (server/seed/export-*.csv) ----------

/** Minimal CSV reader: quoted fields may hold commas and "" escapes. */
function readCsv(file: string): Record<string, string>[] {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const CAT: Record<string, string> = { Whisky: 'Whiskey' };
const SPIRITS = new Set(['Whiskey', 'Rum', 'Vodka', 'Gin', 'Brandy']);
const SIZE_NAME: Record<number, string> = { 90: 'Nip', 180: 'Quarter', 375: 'Pint', 750: 'Full', 1000: 'Litre' };
/** Usual bottles per case by size. The export has no case sizes: these are common defaults; correct in Catalog. */
const caseFor = (ml: number) => (ml <= 60 ? 120 : ml <= 100 ? 96 : ml <= 200 ? 48 : ml <= 500 ? 24 : ml <= 750 ? 12 : ml <= 1000 ? 9 : 6);
const key = (brand: string, ml: number | null, packing: string) => `${brand.toLowerCase().replace(/[^a-z0-9]/g, '')}|${ml}|${packing}`;

function exportProduct(r: Record<string, string>): Product | null {
  const ml = Number(r.size_ml);
  if (!r.brand || !(ml > 0)) return null;
  const brand = r.variant ? `${r.brand} ${r.variant}` : r.brand; // this catalogue keeps the variant in the brand ("Kingfisher Strong")
  const category = CAT[r.category] ?? r.category ?? 'Other';
  const packing: Packing = r.container === 'Can' ? 'Can' : 'Bottle';
  const size_name = SPIRITS.has(category) ? SIZE_NAME[ml] ?? null : null;
  return {
    id: `x-${r.slug}`, sku: r.slug.toUpperCase(), company: '', brand, category, type: null, packing,
    name: `${brand}${size_name ? ` ${size_name}` : ''} ${ml} ml${category === 'Beer' || packing === 'Can' ? ` ${packing}` : ''}`,
    size_name, volume_ml: ml, case_sizes: [caseFor(ml)],
  };
}

function seedExport() {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seed');
  const pFile = path.join(dir, 'export-products.csv'), prFile = path.join(dir, 'export-prices-unchecked.csv');

  if (!flags.get().export_v1 && fs.existsSync(pFile)) {
    const have = new Set(products.all().map(p => key(p.brand, p.volume_ml, p.packing)));
    const add: Product[] = [];
    let flagged = 0;
    for (const r of readCsv(pFile)) {
      const p = exportProduct(r);
      if (!p || products.get(p.id) || have.has(key(p.brand, p.volume_ml, p.packing))) continue; // merge: skip duplicates
      have.add(key(p.brand, p.volume_ml, p.packing));
      add.push(p);
      if (r.needs_check) flagged++;
    }
    products.replace([...products.all(), ...add]);
    flags.set({ ...flags.get(), export_v1: true });
    console.log(`[seed] export catalogue: ${add.length} products added (${flagged} marked "needs check" in the export)`);
  }

  // Unchecked shelf prices -> central bottle price, only where no central price exists yet (never overwrites real data).
  if (!flags.get().export_prices_v1 && fs.existsSync(prFile)) {
    const byKey = new Map<string, Product[]>();
    for (const p of products.all()) {
      const k = key(p.brand, p.volume_ml, p.packing);
      byKey.set(k, [...(byKey.get(k) ?? []), p]);
    }
    const rows: (Price & { id: string })[] = [];
    let missed = 0;
    for (const r of readCsv(prFile)) {
      const brand = r.variant ? `${r.brand} ${r.variant}` : r.brand;
      const p = byKey.get(key(brand, Number(r.size_ml), 'Bottle'))?.[0];
      const rupees = Number(r.price_inr);
      if (!p || !(rupees > 0)) { missed++; continue; }
      const case_size = p.case_sizes[0];
      const id = priceId({ product_id: p.id, supplier_id: 'central', case_size });
      if (prices.get(id)) continue;
      rows.push({ id, product_id: p.id, supplier_id: 'central', case_size, bottle_paise: Math.round(rupees * 100), case_paise: null });
    }
    prices.replace([...prices.all(), ...rows]);
    flags.set({ ...flags.get(), export_prices_v1: true });
    console.log(`[seed] export prices: ${rows.length} central bottle prices set (unchecked), ${missed} had no matching product`);
  }
}
