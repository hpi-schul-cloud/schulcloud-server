import { type BoardImportSource, type IntermediateBoard, type IntermediateSection } from '@modules/board-import';
import { isJsonObject, type JsonObject } from './padlet-json';

export interface PadletBoardData {
	wall: JsonObject;
	// Empty for a Padlet that does not show sections.
	sections: JsonObject[];
	posts: JsonObject[];
}

const GROUP_BY_SECTION = 'section';

const toText = (value: unknown): string => (typeof value === 'string' ? value : '');

const toSortIndex = (value: unknown): number => (typeof value === 'number' ? value : 0);

// Each Padlet has a default section, but shows its sections only with this setting. The setting does not depend on
// the view of the Padlet.
export const hasPadletSections = (wall: JsonObject): boolean => {
	const arrangement = isJsonObject(wall.wish_arrangement) ? wall.wish_arrangement : {};
	const hasSections = arrangement.group_by === GROUP_BY_SECTION;

	return hasSections;
};

const mapSections = (sections: JsonObject[]): IntermediateSection[] => {
	const mappedSections = sections
		.map((section) => (isJsonObject(section.attributes) ? section.attributes : {}))
		.sort((a, b) => toSortIndex(a.sort_index) - toSortIndex(b.sort_index))
		.map((attributes): IntermediateSection => {
			return { title: toText(attributes.title), cards: [] };
		});

	return mappedSections;
};

// ADR 0015 says what a source maps. A Padlet that does not show sections becomes one section without a title.
export const mapPadletBoard = (data: PadletBoardData, source: BoardImportSource): IntermediateBoard => {
	const { wall, sections } = data;

	const intermediateBoard: IntermediateBoard = {
		version: 1,
		source: { ...source },
		title: toText(wall.title),
		description: toText(wall.description),
		sections: hasPadletSections(wall) ? mapSections(sections) : [{ title: '', cards: [] }],
	};

	return intermediateBoard;
};
