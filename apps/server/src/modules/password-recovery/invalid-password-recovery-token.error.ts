export class InvalidPasswordRecoveryTokenError extends Error {
	constructor() {
		super('The password recovery token is invalid, expired, or already used.');
		this.name = InvalidPasswordRecoveryTokenError.name;
	}
}
