// The script variables the scripts read, which an instance keeps under System > ENV Variables and a test run reads from
// .env.test. A deploy doesn't send them, and one the instance can't decrypt reads as unset.

type Env = { [key: string]: string };

/** The script variable `name`, which fails the script when it's unset. */
function variable(env: Env, name: string): string {
	const value = env[name];

	if (!value) throw new Error(`${name} is not set: add it under System > ENV Variables`);

	return value;
}

/** The root account's DID. Unset fails the script, so it can't pass as an account that has no records. */
export const rootDid = (env: Env): string => variable(env, 'ROOT_DID');

/** The at:// URI of the userinput.app space bug reports post to. Unset fails the script, so no space can pass as it. */
export const userinputSpace = (env: Env): string => variable(env, 'USERINPUT_SPACE');
