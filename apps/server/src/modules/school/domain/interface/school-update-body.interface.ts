import { type SchoolProps } from '../do';
import { type SchoolPermissions } from '../type';

export interface SchoolUpdateBody {
	name?: SchoolProps['name'];
	officialSchoolNumber?: SchoolProps['officialSchoolNumber'];
	logo?: SchoolProps['logo'];
	fileStorageType?: SchoolProps['fileStorageType'];
	language?: SchoolProps['language'];
	features?: SchoolProps['features'];
	permissions?: SchoolPermissions;
	countyId?: string;
}
