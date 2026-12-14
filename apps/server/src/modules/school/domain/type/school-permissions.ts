import { type Permission } from '@shared/domain/interface';

export interface TeacherPermission {
	[Permission.STUDENT_LIST]?: boolean;
}

export type SchoolPermissions = {
	teacher?: TeacherPermission;
};

export interface StoredSchoolRolePermissions extends TeacherPermission {
	[Permission.STUDENT_CREATE]?: boolean | null;
	[Permission.TEACHER_CREATE]?: boolean | null;
}

export interface StoredSchoolPermissions {
	[role: string]: StoredSchoolRolePermissions | null | undefined;
}
